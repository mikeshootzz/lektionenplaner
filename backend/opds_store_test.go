package main

import (
	"bytes"
	"errors"
	"reflect"
	"testing"
)

func TestOPDSStore(t *testing.T) {
	s, _ := newStore(t)

	ta, err := s.FeedToken(ctx, "a")
	if err != nil || len(ta) != 32 {
		t.Fatalf("token %q %v", ta, err)
	}
	if again, _ := s.FeedToken(ctx, "a"); again != ta {
		t.Fatal("token not stable")
	}
	if tb, _ := s.FeedToken(ctx, "b"); tb == ta {
		t.Fatal("tokens shared between users")
	}
	if sub, err := s.SubForToken(ctx, ta); err != nil || sub != "a" {
		t.Fatal(sub, err)
	}
	if _, err := s.SubForToken(ctx, "nope"); !errors.Is(err, errNotFound) {
		t.Fatal(err)
	}
	ta2, err := s.RotateFeedToken(ctx, "a")
	if err != nil || ta2 == ta || len(ta2) != 32 {
		t.Fatal(ta2, err)
	}
	if _, err := s.SubForToken(ctx, ta); !errors.Is(err, errNotFound) {
		t.Fatal("old token still valid")
	}
	if sub, _ := s.SubForToken(ctx, ta2); sub != "a" {
		t.Fatal(sub)
	}

	pdf3 := []byte("%PDF-3")
	for _, b := range []struct {
		id, title, at string
		pdf           []byte
	}{
		{"p1", "T1", "2026-12-16T10:00:00Z", []byte("%PDF-1")},
		{"p2", "T2", "2026-12-16T11:00:00Z", []byte("%PDF-2")},
		{"p1", "T1b", "2026-12-16T12:00:00Z", pdf3},
	} {
		if err := s.PutBook(ctx, "a", b.id, b.title, b.at, b.pdf); err != nil {
			t.Fatal(err)
		}
	}
	books, err := s.ListBooks(ctx, "a")
	want := []Book{{"p1", "T1b", "2026-12-16T12:00:00Z"}, {"p2", "T2", "2026-12-16T11:00:00Z"}}
	if err != nil || !reflect.DeepEqual(books, want) {
		t.Fatal(books, err)
	}
	if got, err := s.GetBook(ctx, "a", "p1"); err != nil || !bytes.Equal(got, pdf3) {
		t.Fatal(got, err)
	}
	if _, err := s.GetBook(ctx, "b", "p1"); !errors.Is(err, errNotFound) {
		t.Fatal(err)
	}
	if books, err := s.ListBooks(ctx, "b"); err != nil || books == nil || len(books) != 0 {
		t.Fatal(books, err)
	}
}
