package main

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"golang.org/x/oauth2"
)

func TestSafeReturn(t *testing.T) {
	cases := map[string]string{
		"https://app.example/":          "https://app.example/",
		"https://app.example/?x=1#a":    "https://app.example/?x=1#a",
		"https://app.example.evil.com/": "https://app.example/",
		"https://evil.example/":         "https://app.example/",
		"//evil.example":                "https://app.example/",
		"":                              "https://app.example/",
		"https://app.example@evil.com/": "https://app.example/",
		`https://app.example\evil.com/`: "https://app.example/",
		"https://app.example":           "https://app.example/",
	}
	for in, want := range cases {
		if got := safeReturn(origin, in); got != want {
			t.Errorf("safeReturn(%q) = %q, want %q", in, got, want)
		}
	}
}

// newAuthTestServer's token endpoint fails the test if the callback ever calls it.
func newAuthTestServer(t *testing.T) *server {
	s := newTestServer(t)
	idp := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		t.Errorf("unexpected token exchange")
		http.Error(w, "no", http.StatusBadRequest)
	}))
	t.Cleanup(idp.Close)
	s.auth = &authClient{oauth: oauth2.Config{
		ClientID:    "cid",
		Endpoint:    oauth2.Endpoint{AuthURL: "https://idp.example/authorize", TokenURL: idp.URL + "/token"},
		RedirectURL: "https://api.example/auth/callback",
		Scopes:      []string{"openid", "profile", "email"},
	}}
	return s
}

func TestLoginRedirect(t *testing.T) {
	s := newAuthTestServer(t)
	rec := s.do("GET", "/auth/login?return="+url.QueryEscape("https://app.example/x"), "", "", nil)
	if rec.Code != 302 {
		t.Fatal(rec.Code)
	}
	loc, err := url.Parse(rec.Header().Get("Location"))
	if err != nil || !strings.HasPrefix(loc.String(), "https://idp.example/authorize?") {
		t.Fatal(loc)
	}
	q := loc.Query()
	for _, k := range []string{"state", "nonce", "code_challenge"} {
		if q.Get(k) == "" {
			t.Fatalf("missing %s in %s", k, loc)
		}
	}
	if q.Get("code_challenge_method") != "S256" {
		t.Fatal(loc)
	}
	req := httptest.NewRequest("GET", "/", nil)
	for _, c := range rec.Result().Cookies() {
		req.AddCookie(c)
	}
	var ls loginState
	if !readSignedCookie(req, s.cfg.SessionKey, loginCookie, &ls) {
		t.Fatal("no lp_login cookie")
	}
	if ls.Return != "https://app.example/x" || ls.State != q.Get("state") || ls.Nonce != q.Get("nonce") ||
		ls.Verifier == "" || !ls.Exp.Equal(s.now().Add(loginTTL)) {
		t.Fatalf("%+v", ls)
	}
}

// callback400 runs /auth/callback?query, with an lp_login cookie holding ls if non-nil,
// and checks for 400 and a cleared lp_login.
func callback400(t *testing.T, s *server, query string, ls *loginState) {
	t.Helper()
	req := httptest.NewRequest("GET", "/auth/callback?"+query, nil)
	if ls != nil {
		rec := httptest.NewRecorder()
		setSignedCookie(rec, s.cfg.SessionKey, loginCookie, *ls, loginTTL)
		req.AddCookie(rec.Result().Cookies()[0])
	}
	out := httptest.NewRecorder()
	s.routes().ServeHTTP(out, req)
	c := out.Result().Cookies()
	if out.Code != 400 || len(c) != 1 || c[0].Name != loginCookie || c[0].MaxAge >= 0 {
		t.Fatalf("%s: %d %+v", query, out.Code, c)
	}
}

func validLogin(s *server) *loginState {
	return &loginState{State: "right", Nonce: "n", Verifier: "v", Return: origin + "/", Exp: s.now().Add(loginTTL)}
}

func TestCallbackBadState(t *testing.T) {
	s := newAuthTestServer(t)
	callback400(t, s, "state=wrong&code=x", validLogin(s))
	callback400(t, s, "state=wrong&code=x", nil)
}

func TestCallbackExpiredState(t *testing.T) {
	s := newAuthTestServer(t)
	ls := validLogin(s)
	ls.Exp = s.now().Add(-time.Second)
	callback400(t, s, "state=right&code=x", ls)
}

func TestCallbackIdPError(t *testing.T) {
	s := newAuthTestServer(t)
	callback400(t, s, "state=right&error=access_denied&error_description=nope", validLogin(s))
}

func TestLogout(t *testing.T) {
	s := newAuthTestServer(t)
	rec := s.do("POST", "/auth/logout", "u1", "", withOrigin)
	if rec.Code != 204 {
		t.Fatal(rec.Code)
	}
	c := rec.Result().Cookies()
	if len(c) != 1 || c[0].Name != sessionCookie || c[0].MaxAge >= 0 {
		t.Fatalf("%+v", c)
	}
	if code := s.do("POST", "/auth/logout", "u1", "", nil).Code; code != 403 {
		t.Fatal(code)
	}
}
