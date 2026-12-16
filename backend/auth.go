package main

import (
	"context"
	"crypto/rand"
	"errors"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/coreos/go-oidc/v3/oidc"
	"golang.org/x/oauth2"
)

const (
	sessionTTL = 30 * 24 * time.Hour
	loginTTL   = 10 * time.Minute
)

type authClient struct {
	oauth    oauth2.Config
	verifier *oidc.IDTokenVerifier
}

func newAuthClient(ctx context.Context, cfg Config) (*authClient, error) {
	p, err := oidc.NewProvider(ctx, cfg.Issuer)
	if err != nil {
		return nil, err
	}
	return &authClient{
		oauth: oauth2.Config{
			ClientID:     cfg.ClientID,
			ClientSecret: cfg.ClientSecret,
			Endpoint:     p.Endpoint(),
			RedirectURL:  cfg.PublicURL + "/auth/callback",
			Scopes:       []string{oidc.ScopeOpenID, "profile", "email"},
		},
		verifier: p.Verifier(&oidc.Config{ClientID: cfg.ClientID}),
	}, nil
}

// loginState travels in the signed lp_login cookie between login and callback.
type loginState struct{ State, Nonce, Verifier, Return string }

// safeReturn allows only URLs on the frontend origin; anything else maps to its root.
func safeReturn(frontendOrigin, ret string) string {
	if strings.HasPrefix(ret, frontendOrigin+"/") {
		return ret
	}
	return frontendOrigin + "/"
}

func randomString() string {
	b := make([]byte, 32)
	rand.Read(b)
	return b64.EncodeToString(b)
}

func (s *server) handleLogin(w http.ResponseWriter, r *http.Request) {
	ls := loginState{
		State:    randomString(),
		Nonce:    randomString(),
		Verifier: oauth2.GenerateVerifier(),
		Return:   safeReturn(s.cfg.FrontendOrigin, r.URL.Query().Get("return")),
	}
	setSignedCookie(w, s.cfg.SessionKey, loginCookie, ls, loginTTL)
	http.Redirect(w, r, s.auth.oauth.AuthCodeURL(ls.State,
		oidc.Nonce(ls.Nonce), oauth2.S256ChallengeOption(ls.Verifier)), http.StatusFound)
}

func (s *server) handleCallback(w http.ResponseWriter, r *http.Request) {
	sess, ret, err := s.finishLogin(r)
	if err != nil {
		slog.Warn("login failed", "err", err)
		http.Error(w, "login failed", http.StatusBadRequest)
		return
	}
	clearCookie(w, loginCookie)
	setSignedCookie(w, s.cfg.SessionKey, sessionCookie, sess, sessionTTL)
	http.Redirect(w, r, ret, http.StatusFound)
}

func (s *server) finishLogin(r *http.Request) (Session, string, error) {
	var ls loginState
	if !readSignedCookie(r, s.cfg.SessionKey, loginCookie, &ls) {
		return Session{}, "", errors.New("missing login cookie")
	}
	q := r.URL.Query()
	if ls.State == "" || q.Get("state") != ls.State {
		return Session{}, "", errors.New("state mismatch")
	}
	tok, err := s.auth.oauth.Exchange(r.Context(), q.Get("code"), oauth2.VerifierOption(ls.Verifier))
	if err != nil {
		return Session{}, "", err
	}
	raw, ok := tok.Extra("id_token").(string)
	if !ok {
		return Session{}, "", errors.New("no id_token")
	}
	idt, err := s.auth.verifier.Verify(r.Context(), raw)
	if err != nil {
		return Session{}, "", err
	}
	if idt.Nonce != ls.Nonce {
		return Session{}, "", errors.New("nonce mismatch")
	}
	var c struct{ Name, Email string }
	if err := idt.Claims(&c); err != nil {
		return Session{}, "", err
	}
	name := c.Name
	if name == "" {
		name = c.Email
	}
	return Session{Sub: idt.Subject, Name: name, Exp: s.now().Add(sessionTTL)}, ls.Return, nil
}

func (s *server) handleLogout(w http.ResponseWriter, r *http.Request) {
	clearCookie(w, sessionCookie)
	w.WriteHeader(http.StatusNoContent)
}
