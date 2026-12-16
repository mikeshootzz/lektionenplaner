package main

import (
	"encoding/base64"
	"strings"
	"testing"
)

func key(n int) string { return base64.StdEncoding.EncodeToString(make([]byte, n)) }

func env(over map[string]string) func(string) string {
	m := map[string]string{
		"LP_ISSUER":          "https://id.example",
		"LP_CLIENT_ID":       "cid",
		"LP_CLIENT_SECRET":   "secret",
		"LP_PUBLIC_URL":      "https://api.example",
		"LP_FRONTEND_ORIGIN": "https://app.example",
		"LP_DATA_KEY":        key(32),
		"LP_SESSION_KEY":     key(32),
	}
	for k, v := range over {
		m[k] = v
	}
	return func(k string) string { return m[k] }
}

func TestLoadConfigValid(t *testing.T) {
	c, err := loadConfig(env(nil))
	if err != nil {
		t.Fatal(err)
	}
	if c.DBPath != "/data/lp.db" || c.Addr != ":8080" || len(c.DataKey) != 32 || len(c.SessionKey) != 32 {
		t.Fatalf("unexpected config %+v", c)
	}
	if c.Issuer != "https://id.example" || c.FrontendOrigin != "https://app.example" {
		t.Fatalf("unexpected config %+v", c)
	}
}

func TestLoadConfigErrors(t *testing.T) {
	cases := []struct{ name, v, val string }{
		{"missing issuer", "LP_ISSUER", ""},
		{"data key not base64", "LP_DATA_KEY", "!!notbase64"},
		{"session key 16 bytes", "LP_SESSION_KEY", key(16)},
		{"origin trailing slash", "LP_FRONTEND_ORIGIN", "https://app.example/"},
		{"origin with path", "LP_FRONTEND_ORIGIN", "https://app.example/x"},
		{"public url with path", "LP_PUBLIC_URL", "https://api.example/x"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			_, err := loadConfig(env(map[string]string{c.v: c.val}))
			if err == nil || !strings.Contains(err.Error(), c.v) {
				t.Fatalf("want error naming %s, got %v", c.v, err)
			}
		})
	}
}
