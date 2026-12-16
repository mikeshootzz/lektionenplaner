package main

import (
	"encoding/base64"
	"fmt"
	"net/url"
)

type Config struct {
	Issuer, ClientID, ClientSecret, PublicURL, FrontendOrigin, DBPath, Addr string
	DataKey, SessionKey                                                     []byte
}

func loadConfig(getenv func(string) string) (Config, error) {
	var c Config
	var err error
	req := func(name string) string {
		v := getenv(name)
		if v == "" && err == nil {
			err = fmt.Errorf("%s is required", name)
		}
		return v
	}
	def := func(name, d string) string {
		if v := getenv(name); v != "" {
			return v
		}
		return d
	}
	key := func(name string) []byte {
		v := req(name)
		if v == "" {
			return nil
		}
		b, e := base64.StdEncoding.DecodeString(v)
		if e != nil || len(b) != 32 {
			if err == nil {
				err = fmt.Errorf("%s must be base64 of exactly 32 bytes", name)
			}
			return nil
		}
		return b
	}
	origin := func(name string) string {
		v := req(name)
		if v == "" {
			return ""
		}
		u, e := url.Parse(v)
		if e != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" ||
			u.Path != "" || u.RawQuery != "" || u.Fragment != "" || u.User != nil {
			if err == nil {
				err = fmt.Errorf("%s must be scheme and host only, e.g. https://app.example", name)
			}
		}
		return v
	}

	c.Issuer = req("LP_ISSUER")
	c.ClientID = req("LP_CLIENT_ID")
	c.ClientSecret = req("LP_CLIENT_SECRET")
	c.PublicURL = origin("LP_PUBLIC_URL")
	c.FrontendOrigin = origin("LP_FRONTEND_ORIGIN")
	c.DataKey = key("LP_DATA_KEY")
	c.SessionKey = key("LP_SESSION_KEY")
	c.DBPath = def("LP_DB_PATH", "/data/lp.db")
	c.Addr = def("LP_ADDR", ":8080")
	return c, err
}
