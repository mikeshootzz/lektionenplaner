package main

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"database/sql"
	"errors"
	"fmt"
	"time"

	_ "modernc.org/sqlite"
)

type PlanMeta struct {
	ID        string `json:"id"`
	UpdatedAt string `json:"updatedAt"`
	Deleted   bool   `json:"deleted"`
}

var errNotFound = errors.New("not found")

type Store struct {
	db  *sql.DB
	gcm cipher.AEAD
}

const schema = `CREATE TABLE IF NOT EXISTS plans (
  sub        TEXT NOT NULL,
  id         TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted    INTEGER NOT NULL DEFAULT 0,
  blob       BLOB,
  PRIMARY KEY (sub, id)
);
CREATE TABLE IF NOT EXISTS opds_tokens (sub TEXT PRIMARY KEY, token TEXT NOT NULL UNIQUE);
CREATE TABLE IF NOT EXISTS opds_books (
  sub        TEXT NOT NULL,
  id         TEXT NOT NULL,
  title      TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  blob       BLOB NOT NULL,
  PRIMARY KEY (sub, id)
)`

func openStore(path string, key []byte) (*Store, error) {
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	db, err := sql.Open("sqlite", path)
	if err != nil {
		return nil, err
	}
	// ponytail: single connection, fine for a personal server
	db.SetMaxOpenConns(1)
	if _, err := db.Exec(schema); err != nil {
		db.Close()
		return nil, err
	}
	return &Store{db: db, gcm: gcm}, nil
}

func (s *Store) Close() error { return s.db.Close() }

func (s *Store) List(ctx context.Context, sub string) ([]PlanMeta, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT id, updated_at, deleted FROM plans WHERE sub = ? ORDER BY id`, sub)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []PlanMeta{}
	for rows.Next() {
		var m PlanMeta
		if err := rows.Scan(&m.ID, &m.UpdatedAt, &m.Deleted); err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

func (s *Store) Get(ctx context.Context, sub, id string) ([]byte, error) {
	var blob []byte
	var deleted bool
	err := s.db.QueryRowContext(ctx, `SELECT blob, deleted FROM plans WHERE sub = ? AND id = ?`, sub, id).Scan(&blob, &deleted)
	if errors.Is(err, sql.ErrNoRows) || (err == nil && deleted) {
		return nil, errNotFound
	}
	if err != nil {
		return nil, err
	}
	return s.open(blob, aad(sub, id))
}

func aad(sub, id string) []byte { return []byte(sub + "\x00" + id) }

// seal encrypts with a random nonce prepended.
func (s *Store) seal(plain, aad []byte) ([]byte, error) {
	nonce := make([]byte, s.gcm.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return nil, err
	}
	return s.gcm.Seal(nonce, nonce, plain, aad), nil
}

func (s *Store) open(blob, aad []byte) ([]byte, error) {
	n := s.gcm.NonceSize()
	if len(blob) < n {
		return nil, errors.New("corrupt blob")
	}
	return s.gcm.Open(nil, blob[:n], blob[n:], aad)
}

func (s *Store) Put(ctx context.Context, sub, id, updatedAt string, plan []byte) (PlanMeta, bool, error) {
	blob, err := s.seal(plan, aad(sub, id))
	if err != nil {
		return PlanMeta{}, false, err
	}
	return s.write(ctx, sub, id, updatedAt, false, blob)
}

func (s *Store) Delete(ctx context.Context, sub, id, at string) (PlanMeta, bool, error) {
	return s.write(ctx, sub, id, at, true, nil)
}

// write stores the row only if updatedAt is strictly newer than the stored one.
func (s *Store) write(ctx context.Context, sub, id, updatedAt string, deleted bool, blob []byte) (PlanMeta, bool, error) {
	newT, err := time.Parse(time.RFC3339Nano, updatedAt)
	if err != nil {
		return PlanMeta{}, false, fmt.Errorf("invalid updatedAt: %w", err)
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return PlanMeta{}, false, err
	}
	defer tx.Rollback()

	var cur PlanMeta
	err = tx.QueryRowContext(ctx, `SELECT id, updated_at, deleted FROM plans WHERE sub = ? AND id = ?`, sub, id).
		Scan(&cur.ID, &cur.UpdatedAt, &cur.Deleted)
	switch {
	case err == nil:
		curT, perr := time.Parse(time.RFC3339Nano, cur.UpdatedAt)
		if perr == nil && !newT.After(curT) {
			return cur, false, nil
		}
	case !errors.Is(err, sql.ErrNoRows):
		return PlanMeta{}, false, err
	}
	_, err = tx.ExecContext(ctx, `INSERT INTO plans (sub, id, updated_at, deleted, blob) VALUES (?, ?, ?, ?, ?)
		ON CONFLICT (sub, id) DO UPDATE SET updated_at = excluded.updated_at, deleted = excluded.deleted, blob = excluded.blob`,
		sub, id, updatedAt, deleted, blob)
	if err != nil {
		return PlanMeta{}, false, err
	}
	if err := tx.Commit(); err != nil {
		return PlanMeta{}, false, err
	}
	return PlanMeta{ID: id, UpdatedAt: updatedAt, Deleted: deleted}, true, nil
}
