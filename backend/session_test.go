package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func cookieReq(t *testing.T, rec *httptest.ResponseRecorder) *http.Request {
	t.Helper()
	r := httptest.NewRequest("GET", "/", nil)
	for _, c := range rec.Result().Cookies() {
		r.AddCookie(c)
	}
	return r
}

func TestSessionRoundTrip(t *testing.T) {
	k := []byte("0123456789abcdef0123456789abcdef")
	now := time.Now()
	rec := httptest.NewRecorder()
	setSignedCookie(rec, k, sessionCookie, Session{Sub: "u1", Name: "Ann", Exp: now.Add(time.Hour)}, 30*24*time.Hour)
	c := rec.Result().Cookies()[0]
	if c.Name != sessionCookie || !c.HttpOnly || !c.Secure || c.SameSite != http.SameSiteLaxMode ||
		c.Path != "/" || c.Domain != "" || c.MaxAge != 30*24*3600 {
		t.Fatalf("bad cookie flags: %+v", c)
	}
	s, ok := readSession(cookieReq(t, rec), k, now)
	if !ok || s.Sub != "u1" || s.Name != "Ann" {
		t.Fatalf("got %+v ok=%v", s, ok)
	}
}

func TestSessionTampered(t *testing.T) {
	k := []byte("0123456789abcdef0123456789abcdef")
	now := time.Now()
	rec := httptest.NewRecorder()
	setSignedCookie(rec, k, sessionCookie, Session{Sub: "u1", Exp: now.Add(time.Hour)}, time.Hour)
	c := rec.Result().Cookies()[0]
	b := []byte(c.Value)
	if b[2] == 'A' {
		b[2] = 'B'
	} else {
		b[2] = 'A'
	}
	r := httptest.NewRequest("GET", "/", nil)
	r.AddCookie(&http.Cookie{Name: c.Name, Value: string(b)})
	if _, ok := readSession(r, k, now); ok {
		t.Fatal("tampered accepted")
	}
	if _, ok := readSession(cookieReq(t, rec), []byte("another-key-another-key-another!"), now); ok {
		t.Fatal("wrong key accepted")
	}
	r2 := httptest.NewRequest("GET", "/", nil)
	r2.AddCookie(&http.Cookie{Name: c.Name, Value: strings.Split(c.Value, ".")[0]})
	if _, ok := readSession(r2, k, now); ok {
		t.Fatal("unsigned accepted")
	}
}

func TestSessionExpired(t *testing.T) {
	k := []byte("0123456789abcdef0123456789abcdef")
	now := time.Now()
	rec := httptest.NewRecorder()
	setSignedCookie(rec, k, sessionCookie, Session{Sub: "u1", Exp: now.Add(-time.Second)}, time.Hour)
	if _, ok := readSession(cookieReq(t, rec), k, now); ok {
		t.Fatal("expired accepted")
	}
}

func TestClearCookie(t *testing.T) {
	rec := httptest.NewRecorder()
	clearCookie(rec, sessionCookie)
	if c := rec.Result().Cookies()[0]; c.MaxAge >= 0 {
		t.Fatalf("MaxAge=%d", c.MaxAge)
	}
}
