package main

import (
	"bytes"
	"encoding/json"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

const origin = "https://app.example"

func newTestServer(t *testing.T) *server {
	t.Helper()
	st, err := openStore(filepath.Join(t.TempDir(), "p.db"), make([]byte, 32))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	now := time.Date(2026, 12, 16, 12, 0, 0, 0, time.UTC)
	return &server{
		cfg:   Config{FrontendOrigin: origin, SessionKey: make([]byte, 32)},
		store: st,
		now:   func() time.Time { return now },
	}
}

func (s *server) do(method, path, sub, body string, hdr map[string]string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	for k, v := range hdr {
		req.Header.Set(k, v)
	}
	if sub != "" {
		rec := httptest.NewRecorder()
		setSignedCookie(rec, s.cfg.SessionKey, sessionCookie,
			Session{Sub: sub, Name: "Mike", Exp: s.now().Add(time.Hour)}, time.Hour)
		req.AddCookie(rec.Result().Cookies()[0])
	}
	rec := httptest.NewRecorder()
	s.routes().ServeHTTP(rec, req)
	return rec
}

var withOrigin = map[string]string{"Origin": origin}

func planBody(id, at string) string {
	return `{"schemaVersion":1,"id":"` + id + `","updatedAt":"` + at + `","blocks":[]}`
}

func TestHealthz(t *testing.T) {
	rec := newTestServer(t).do("GET", "/healthz", "", "", map[string]string{"Origin": origin})
	if rec.Code != 200 || rec.Header().Get("Access-Control-Allow-Origin") != "" {
		t.Fatalf("%d %v", rec.Code, rec.Header())
	}
}

func TestUnauthenticated(t *testing.T) {
	if c := newTestServer(t).do("GET", "/api/plans", "", "", nil).Code; c != 401 {
		t.Fatal(c)
	}
}

func TestPreflight(t *testing.T) {
	s := newTestServer(t)
	for _, p := range []string{"/api/plans/x", "/auth/logout"} {
		rec := s.do("OPTIONS", p, "", "", withOrigin)
		h := rec.Header()
		if rec.Code != 204 || h.Get("Access-Control-Allow-Origin") != origin ||
			h.Get("Access-Control-Allow-Credentials") != "true" ||
			!strings.Contains(h.Get("Access-Control-Allow-Methods"), "PUT") ||
			!strings.Contains(h.Get("Access-Control-Allow-Methods"), "DELETE") ||
			!strings.Contains(h.Get("Access-Control-Allow-Headers"), "Content-Type") {
			t.Fatalf("%s: %d %v", p, rec.Code, h)
		}
	}
	rec := s.do("OPTIONS", "/api/plans/x", "", "", map[string]string{"Origin": "https://evil.example"})
	if rec.Header().Get("Access-Control-Allow-Origin") != "" {
		t.Fatal("evil origin allowed")
	}
}

func TestMe(t *testing.T) {
	rec := newTestServer(t).do("GET", "/api/me", "u1", "", nil)
	if rec.Code != 200 || strings.TrimSpace(rec.Body.String()) != `{"sub":"u1","name":"Mike"}` {
		t.Fatalf("%d %s", rec.Code, rec.Body)
	}
}

func TestPutListGet(t *testing.T) {
	s := newTestServer(t)
	body := planBody("p1", "2026-12-16T11:00:00.000Z")
	if c := s.do("PUT", "/api/plans/p1", "u1", body, withOrigin).Code; c != 204 {
		t.Fatal(c)
	}
	rec := s.do("GET", "/api/plans", "u1", "", nil)
	want := `[{"id":"p1","updatedAt":"2026-12-16T11:00:00.000Z","deleted":false}]`
	if strings.TrimSpace(rec.Body.String()) != want {
		t.Fatal(rec.Body)
	}
	rec = s.do("GET", "/api/plans/p1", "u1", "", withOrigin)
	var a, b any
	json.Unmarshal(rec.Body.Bytes(), &a)
	json.Unmarshal([]byte(body), &b)
	if rec.Code != 200 || rec.Header().Get("Content-Type") != "application/json" ||
		!bytes.Equal(mustJSON(a), mustJSON(b)) {
		t.Fatalf("%d %v %s", rec.Code, rec.Header(), rec.Body)
	}
	if rec.Header().Get("Access-Control-Allow-Origin") != origin {
		t.Fatal("no CORS on GET")
	}
}

func mustJSON(v any) []byte { b, _ := json.Marshal(v); return b }

func TestListEmpty(t *testing.T) {
	rec := newTestServer(t).do("GET", "/api/plans", "u1", "", nil)
	if strings.TrimSpace(rec.Body.String()) != "[]" {
		t.Fatal(rec.Body)
	}
}

func TestPutStale(t *testing.T) {
	s := newTestServer(t)
	s.do("PUT", "/api/plans/p1", "u1", planBody("p1", "2026-12-16T11:00:00.000Z"), withOrigin)
	rec := s.do("PUT", "/api/plans/p1", "u1", planBody("p1", "2026-12-16T10:00:00.000Z"), withOrigin)
	want := `{"id":"p1","updatedAt":"2026-12-16T11:00:00.000Z","deleted":false}`
	if rec.Code != 409 || strings.TrimSpace(rec.Body.String()) != want {
		t.Fatalf("%d %s", rec.Code, rec.Body)
	}
}

func TestPutValidation(t *testing.T) {
	s := newTestServer(t)
	at := "2026-12-16T11:00:00.000Z"
	cases := map[string]string{
		"notjson":   "nope",
		"schema":    `{"schemaVersion":2,"id":"p1","updatedAt":"` + at + `"}`,
		"id":        planBody("other", at),
		"noUpdated": `{"schemaVersion":1,"id":"p1"}`,
		"future6":   planBody("p1", "2026-12-16T12:06:00.000Z"),
	}
	for n, b := range cases {
		if c := s.do("PUT", "/api/plans/p1", "u1", b, withOrigin).Code; c != 400 {
			t.Errorf("%s: %d", n, c)
		}
	}
	long := strings.Repeat("a", 101)
	if c := s.do("PUT", "/api/plans/"+long, "u1", planBody(long, at), withOrigin).Code; c != 400 {
		t.Errorf("long id: %d", c)
	}
	if c := s.do("PUT", "/api/plans/p1", "u1", planBody("p1", "2026-12-16T12:04:00.000Z"), withOrigin).Code; c != 204 {
		t.Errorf("future4: %d", c)
	}
}

func TestPutMissingOrigin(t *testing.T) {
	s := newTestServer(t)
	b := planBody("p1", "2026-12-16T11:00:00.000Z")
	if c := s.do("PUT", "/api/plans/p1", "u1", b, nil).Code; c != 403 {
		t.Error(c)
	}
	if c := s.do("PUT", "/api/plans/p1", "u1", b, map[string]string{"Origin": "https://evil.example"}).Code; c != 403 {
		t.Error(c)
	}
}

func TestBodyLimit(t *testing.T) {
	s := newTestServer(t)
	if c := s.do("PUT", "/api/plans/p1", "u1", strings.Repeat("x", 25<<20+1), withOrigin).Code; c != 413 {
		t.Fatal(c)
	}
}

func TestDelete(t *testing.T) {
	s := newTestServer(t)
	s.do("PUT", "/api/plans/p1", "u1", planBody("p1", "2026-12-16T11:00:00.000Z"), withOrigin)
	if c := s.do("DELETE", "/api/plans/p1?at=2026-12-16T11:30:00.000Z", "u1", "", nil).Code; c != 403 {
		t.Error("no origin", c)
	}
	if c := s.do("DELETE", "/api/plans/p1", "u1", "", withOrigin).Code; c != 400 {
		t.Error("no at", c)
	}
	if c := s.do("DELETE", "/api/plans/p1?at=2026-12-16T10:00:00.000Z", "u1", "", withOrigin).Code; c != 409 {
		t.Error("older", c)
	}
	if c := s.do("DELETE", "/api/plans/p1?at=2026-12-16T11:30:00.000Z", "u1", "", withOrigin).Code; c != 204 {
		t.Error("delete", c)
	}
	if c := s.do("GET", "/api/plans/p1", "u1", "", nil).Code; c != 404 {
		t.Error("get", c)
	}
	if b := s.do("GET", "/api/plans", "u1", "", nil).Body.String(); !strings.Contains(b, `"deleted":true`) {
		t.Error(b)
	}
}

func TestUsersIsolated(t *testing.T) {
	s := newTestServer(t)
	s.do("PUT", "/api/plans/p1", "u1", planBody("p1", "2026-12-16T11:00:00.000Z"), withOrigin)
	if c := s.do("GET", "/api/plans/p1", "u2", "", nil).Code; c != 404 {
		t.Error(c)
	}
	if b := strings.TrimSpace(s.do("GET", "/api/plans", "u2", "", nil).Body.String()); b != "[]" {
		t.Error(b)
	}
}

func TestPutNoSession(t *testing.T) {
	b := planBody("p1", "2026-12-16T11:00:00.000Z")
	if c := newTestServer(t).do("PUT", "/api/plans/p1", "", b, withOrigin).Code; c != 401 {
		t.Fatal(c)
	}
}

func TestAPIGetMissing(t *testing.T) {
	if c := newTestServer(t).do("GET", "/api/plans/missing", "u1", "", nil).Code; c != 404 {
		t.Fatal(c)
	}
}

func TestDeleteMalformedAt(t *testing.T) {
	if c := newTestServer(t).do("DELETE", "/api/plans/p1?at=garbage", "u1", "", withOrigin).Code; c != 400 {
		t.Fatal(c)
	}
}
