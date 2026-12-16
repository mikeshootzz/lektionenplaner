package main

import (
	"encoding/json"
	"encoding/xml"
	"strings"
	"testing"
)

func newOPDSServer(t *testing.T) *server {
	s := newTestServer(t)
	s.cfg.PublicURL = "https://api.example"
	return s
}

func feedURL(t *testing.T, s *server, method, sub string) string {
	t.Helper()
	rec := s.do(method, "/api/opds/token", sub, "", withOrigin)
	var body struct{ FeedURL string }
	if rec.Code != 200 || json.Unmarshal(rec.Body.Bytes(), &body) != nil {
		t.Fatalf("%s token: %d %s", method, rec.Code, rec.Body)
	}
	return body.FeedURL
}

// feedPath strips the public origin so the URL can be requested via s.do.
func feedPath(u string) string { return strings.TrimPrefix(u, "https://api.example") }

var pdfHdr = map[string]string{"Origin": origin, "Content-Type": "application/pdf"}

func TestOPDSToken(t *testing.T) {
	s := newOPDSServer(t)
	u := feedURL(t, s, "GET", "a")
	if !strings.HasPrefix(u, "https://api.example/opds/") || len(feedPath(u)) != len("/opds/")+32 {
		t.Fatal(u)
	}
	if feedURL(t, s, "GET", "a") != u {
		t.Fatal("token not stable")
	}
	if feedURL(t, s, "POST", "a") == u {
		t.Fatal("rotate kept token")
	}
	if c := s.do("POST", "/api/opds/token", "a", "", map[string]string{"Origin": "https://evil.example"}).Code; c != 403 {
		t.Fatal(c)
	}
	if c := s.do("GET", "/api/opds/token", "", "", withOrigin).Code; c != 401 {
		t.Fatal(c)
	}
}

func TestOPDSUploadAndFeed(t *testing.T) {
	s := newOPDSServer(t)
	if rec := s.do("PUT", "/api/opds/p1?title=A%20%26%20B", "a", "%PDF-1.7 x", pdfHdr); rec.Code != 204 {
		t.Fatal(rec.Code, rec.Body)
	}
	// resend replaces, does not duplicate
	if rec := s.do("PUT", "/api/opds/p1?title=A%20%26%20B", "a", "%PDF-1.7 x", pdfHdr); rec.Code != 204 {
		t.Fatal(rec.Code)
	}
	p := feedPath(feedURL(t, s, "GET", "a"))
	rec := s.do("GET", p, "", "", nil)
	body := rec.Body.String()
	if rec.Code != 200 || !strings.HasPrefix(rec.Header().Get("Content-Type"), "application/atom+xml") {
		t.Fatal(rec.Code, rec.Header())
	}
	var feed struct {
		Entries []struct {
			Title string `xml:"title"`
		} `xml:"entry"`
	}
	if err := xml.Unmarshal(rec.Body.Bytes(), &feed); err != nil || len(feed.Entries) != 1 || feed.Entries[0].Title != "A & B" {
		t.Fatal(err, body)
	}
	href := p + "/p1.pdf"
	if !strings.Contains(body, `href="`+href+`"`) {
		t.Fatal(body)
	}
	rec = s.do("GET", href, "", "", nil)
	if rec.Code != 200 || rec.Body.String() != "%PDF-1.7 x" || rec.Header().Get("Content-Type") != "application/pdf" {
		t.Fatal(rec.Code, rec.Header(), rec.Body)
	}
}

func TestOPDSRejects(t *testing.T) {
	s := newOPDSServer(t)
	if c := s.do("PUT", "/api/opds/p1?title=x", "a", "hello", pdfHdr).Code; c != 400 {
		t.Fatal("non-pdf", c)
	}
	if c := s.do("PUT", "/api/opds/p1", "a", "%PDF-1", pdfHdr).Code; c != 400 {
		t.Fatal("no title", c)
	}
	if c := s.do("PUT", "/api/opds/"+strings.Repeat("x", 101)+"?title=x", "a", "%PDF-1", pdfHdr).Code; c != 400 {
		t.Fatal("long id", c)
	}
	big := "%PDF-" + strings.Repeat("x", maxBody)
	if c := s.do("PUT", "/api/opds/p1?title=x", "a", big, pdfHdr).Code; c != 413 {
		t.Fatal("big", c)
	}
	p := feedPath(feedURL(t, s, "GET", "a"))
	if c := s.do("GET", "/opds/wrong", "", "", nil).Code; c != 404 {
		t.Fatal(c)
	}
	if c := s.do("GET", p+"/missing.pdf", "", "", nil).Code; c != 404 {
		t.Fatal(c)
	}
	feedURL(t, s, "POST", "a")
	if c := s.do("GET", p, "", "", nil).Code; c != 404 {
		t.Fatal("old token after rotate", c)
	}
}

func TestOPDSIsolation(t *testing.T) {
	s := newOPDSServer(t)
	s.do("PUT", "/api/opds/p1?title=secret", "a", "%PDF-1", pdfHdr)
	p := feedPath(feedURL(t, s, "GET", "b"))
	if rec := s.do("GET", p, "", "", nil); rec.Code != 200 || strings.Contains(rec.Body.String(), "secret") {
		t.Fatal(rec.Code, rec.Body)
	}
	if c := s.do("GET", p+"/p1.pdf", "", "", nil).Code; c != 404 {
		t.Fatal(c)
	}
}
