package main

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"errors"
)

// Book is one PDF in a user's OPDS feed.
type Book struct {
	ID        string
	Title     string
	UpdatedAt string
}

func bookAAD(sub, id string) []byte { return []byte("opds\x00" + sub + "\x00" + id) }

func newToken() (string, error) {
	b := make([]byte, 16)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}

// FeedToken returns the user's feed token, creating one on first use.
func (s *Store) FeedToken(ctx context.Context, sub string) (string, error) {
	tok, err := newToken()
	if err != nil {
		return "", err
	}
	if _, err := s.db.ExecContext(ctx, `INSERT INTO opds_tokens (sub, token) VALUES (?, ?) ON CONFLICT (sub) DO NOTHING`, sub, tok); err != nil {
		return "", err
	}
	err = s.db.QueryRowContext(ctx, `SELECT token FROM opds_tokens WHERE sub = ?`, sub).Scan(&tok)
	return tok, err
}

// RotateFeedToken replaces the user's token; the old feed URL stops working.
func (s *Store) RotateFeedToken(ctx context.Context, sub string) (string, error) {
	tok, err := newToken()
	if err != nil {
		return "", err
	}
	_, err = s.db.ExecContext(ctx, `INSERT INTO opds_tokens (sub, token) VALUES (?, ?)
		ON CONFLICT (sub) DO UPDATE SET token = excluded.token`, sub, tok)
	return tok, err
}

func (s *Store) SubForToken(ctx context.Context, token string) (string, error) {
	var sub string
	err := s.db.QueryRowContext(ctx, `SELECT sub FROM opds_tokens WHERE token = ?`, token).Scan(&sub)
	if errors.Is(err, sql.ErrNoRows) {
		return "", errNotFound
	}
	return sub, err
}

func (s *Store) PutBook(ctx context.Context, sub, id, title, updatedAt string, pdf []byte) error {
	blob, err := s.seal(pdf, bookAAD(sub, id))
	if err != nil {
		return err
	}
	_, err = s.db.ExecContext(ctx, `INSERT INTO opds_books (sub, id, title, updated_at, blob) VALUES (?, ?, ?, ?, ?)
		ON CONFLICT (sub, id) DO UPDATE SET title = excluded.title, updated_at = excluded.updated_at, blob = excluded.blob`,
		sub, id, title, updatedAt, blob)
	return err
}

// ListBooks returns the user's books, newest first.
func (s *Store) ListBooks(ctx context.Context, sub string) ([]Book, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT id, title, updated_at FROM opds_books WHERE sub = ? ORDER BY updated_at DESC, id`, sub)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Book{}
	for rows.Next() {
		var b Book
		if err := rows.Scan(&b.ID, &b.Title, &b.UpdatedAt); err != nil {
			return nil, err
		}
		out = append(out, b)
	}
	return out, rows.Err()
}

func (s *Store) GetBook(ctx context.Context, sub, id string) ([]byte, error) {
	var blob []byte
	err := s.db.QueryRowContext(ctx, `SELECT blob FROM opds_books WHERE sub = ? AND id = ?`, sub, id).Scan(&blob)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, errNotFound
	}
	if err != nil {
		return nil, err
	}
	return s.open(blob, bookAAD(sub, id))
}
