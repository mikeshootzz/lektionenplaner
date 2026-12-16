package main

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"strings"
	"time"
)

type Session struct {
	Sub  string    `json:"sub"`
	Name string    `json:"name"`
	Exp  time.Time `json:"exp"`
}

const (
	sessionCookie = "lp_session"
	loginCookie   = "lp_login"
)

var b64 = base64.RawURLEncoding

// sign binds the MAC to the cookie name so values are not interchangeable.
func sign(key []byte, name, payload string) []byte {
	m := hmac.New(sha256.New, key)
	m.Write([]byte(name + "." + payload))
	return m.Sum(nil)
}

// setSignedCookie stores v as base64url(json) "." base64url(HMAC-SHA256).
func setSignedCookie(w http.ResponseWriter, key []byte, name string, v any, maxAge time.Duration) {
	raw, err := json.Marshal(v)
	if err != nil {
		panic("setSignedCookie: " + err.Error())
	}
	payload := b64.EncodeToString(raw)
	http.SetCookie(w, &http.Cookie{
		Name:     name,
		Value:    payload + "." + b64.EncodeToString(sign(key, name, payload)),
		Path:     "/",
		MaxAge:   int(maxAge / time.Second),
		HttpOnly: true,
		Secure:   true,
		SameSite: http.SameSiteLaxMode,
	})
}

func readSignedCookie(r *http.Request, key []byte, name string, v any) bool {
	c, err := r.Cookie(name)
	if err != nil {
		return false
	}
	p, s, ok := strings.Cut(c.Value, ".")
	if !ok {
		return false
	}
	raw, err1 := b64.DecodeString(p)
	mac, err2 := b64.DecodeString(s)
	if err1 != nil || err2 != nil || !hmac.Equal(mac, sign(key, name, p)) {
		return false
	}
	return json.Unmarshal(raw, v) == nil
}

func clearCookie(w http.ResponseWriter, name string) {
	http.SetCookie(w, &http.Cookie{
		Name: name, Value: "", Path: "/", MaxAge: -1,
		HttpOnly: true, Secure: true, SameSite: http.SameSiteLaxMode,
	})
}

func readSession(r *http.Request, key []byte, now time.Time) (Session, bool) {
	var s Session
	if !readSignedCookie(r, key, sessionCookie, &s) || !s.Exp.After(now) {
		return Session{}, false
	}
	return s, true
}
