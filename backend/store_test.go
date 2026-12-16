package main

import (
	"bytes"
	"context"
	"database/sql"
	"errors"
	"path/filepath"
	"reflect"
	"testing"
)

const t10 = "2026-12-16T10:00:00.000Z"

var ctx = context.Background()

func newStore(t *testing.T) (*Store, string) {
	t.Helper()
	path := filepath.Join(t.TempDir(), "lp.db")
	s, err := openStore(path, bytes.Repeat([]byte{7}, 32))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })
	return s, path
}

func put(t *testing.T, s *Store, at string) bool {
	t.Helper()
	_, ok, err := s.Put(ctx, "u1", "p1", at, []byte(`{"a":1}`))
	if err != nil {
		t.Fatal(err)
	}
	return ok
}

func TestPutGetRoundTrip(t *testing.T) {
	s, _ := newStore(t)
	if !put(t, s, t10) {
		t.Fatal("want ok")
	}
	got, err := s.Get(ctx, "u1", "p1")
	if err != nil || string(got) != `{"a":1}` {
		t.Fatalf("got %q %v", got, err)
	}
	l, err := s.List(ctx, "u1")
	if err != nil || !reflect.DeepEqual(l, []PlanMeta{{"p1", t10, false}}) {
		t.Fatalf("got %v %v", l, err)
	}
	l, err = s.List(ctx, "u2")
	if err != nil || len(l) != 0 {
		t.Fatalf("got %v %v", l, err)
	}
}

func TestPutOlderOrEqualRejected(t *testing.T) {
	s, _ := newStore(t)
	put(t, s, t10)
	for _, at := range []string{"2026-12-16T09:00:00.000Z", t10} {
		cur, ok, err := s.Put(ctx, "u1", "p1", at, []byte(`{"a":2}`))
		if err != nil || ok || cur.UpdatedAt != t10 {
			t.Fatalf("%s: %v %v %v", at, cur, ok, err)
		}
	}
	got, _ := s.Get(ctx, "u1", "p1")
	if string(got) != `{"a":1}` {
		t.Fatalf("changed: %s", got)
	}
}

func TestCompareParsesTimes(t *testing.T) {
	s, _ := newStore(t)
	put(t, s, t10)
	if put(t, s, "2026-12-16T11:00:00+02:00") {
		t.Fatal("09:00Z should be rejected")
	}
}

func TestDeleteTombstone(t *testing.T) {
	s, _ := newStore(t)
	put(t, s, t10)
	del := "2026-12-16T11:00:00.000Z"
	if _, ok, err := s.Delete(ctx, "u1", "p1", del); err != nil || !ok {
		t.Fatal(ok, err)
	}
	if _, err := s.Get(ctx, "u1", "p1"); !errors.Is(err, errNotFound) {
		t.Fatal(err)
	}
	l, _ := s.List(ctx, "u1")
	if !reflect.DeepEqual(l, []PlanMeta{{"p1", del, true}}) {
		t.Fatal(l)
	}
	if put(t, s, "2026-12-16T10:30:00.000Z") {
		t.Fatal("older than tombstone accepted")
	}
	if !put(t, s, "2026-12-16T12:00:00.000Z") {
		t.Fatal("newer rejected")
	}
	if got, err := s.Get(ctx, "u1", "p1"); err != nil || string(got) != `{"a":1}` {
		t.Fatal(got, err)
	}
}

func TestGetMissing(t *testing.T) {
	s, _ := newStore(t)
	if _, err := s.Get(ctx, "u1", "nope"); !errors.Is(err, errNotFound) {
		t.Fatal(err)
	}
}

func TestBlobEncryptedAndBound(t *testing.T) {
	s, path := newStore(t)
	put(t, s, t10)
	raw, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	defer raw.Close()
	var blob []byte
	if err := raw.QueryRow(`SELECT blob FROM plans WHERE sub='u1' AND id='p1'`).Scan(&blob); err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(blob, []byte(`{"a":1}`)) {
		t.Fatal("plaintext in blob")
	}
	if _, err := raw.Exec(`INSERT INTO plans(sub,id,updated_at,deleted,blob) VALUES('u2','p1',?,0,?)`, t10, blob); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Get(ctx, "u2", "p1"); err == nil || errors.Is(err, errNotFound) {
		t.Fatalf("want auth error, got %v", err)
	}
}

func TestInvalidUpdatedAt(t *testing.T) {
	s, _ := newStore(t)
	if _, _, err := s.Put(ctx, "u1", "p1", "yesterday", []byte(`{}`)); err == nil {
		t.Fatal("want error")
	}
	if _, _, err := s.Delete(ctx, "u1", "p1", "yesterday"); err == nil {
		t.Fatal("want error")
	}
}
