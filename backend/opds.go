package main

import (
	"bytes"
	"encoding/xml"
	"net/http"
	"net/url"
	"strings"
	"time"
)

func (s *server) writeFeedURL(w http.ResponseWriter, token string, err error) {
	if err != nil {
		fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, struct {
		FeedURL string `json:"feedUrl"`
	}{s.cfg.PublicURL + "/opds/" + token})
}

func (s *server) handleFeedToken(w http.ResponseWriter, r *http.Request, sess Session) {
	tok, err := s.store.FeedToken(r.Context(), sess.Sub)
	s.writeFeedURL(w, tok, err)
}

func (s *server) handleRotateToken(w http.ResponseWriter, r *http.Request, sess Session) {
	tok, err := s.store.RotateFeedToken(r.Context(), sess.Sub)
	s.writeFeedURL(w, tok, err)
}

func (s *server) handlePutBook(w http.ResponseWriter, r *http.Request, sess Session) {
	id, title := r.PathValue("id"), strings.TrimSpace(r.URL.Query().Get("title"))
	if len(id) > maxIDLen || title == "" {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	body, ok := readBody(w, r)
	if !ok {
		return
	}
	if !bytes.HasPrefix(body, []byte("%PDF-")) {
		http.Error(w, "not a pdf", http.StatusBadRequest)
		return
	}
	if err := s.store.PutBook(r.Context(), sess.Sub, id, title, s.now().UTC().Format(time.RFC3339), body); err != nil {
		fail(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

type atomLink struct {
	Rel  string `xml:"rel,attr"`
	Type string `xml:"type,attr"`
	Href string `xml:"href,attr"`
}

type atomEntry struct {
	ID      string   `xml:"id"`
	Title   string   `xml:"title"`
	Updated string   `xml:"updated"`
	Link    atomLink `xml:"link"`
}

type atomFeed struct {
	XMLName xml.Name    `xml:"http://www.w3.org/2005/Atom feed"`
	ID      string      `xml:"id"`
	Title   string      `xml:"title"`
	Updated string      `xml:"updated"`
	Entries []atomEntry `xml:"entry"`
}

func (s *server) handleFeed(w http.ResponseWriter, r *http.Request) {
	token := r.PathValue("token")
	sub, err := s.store.SubForToken(r.Context(), token)
	if err != nil {
		fail(w, err)
		return
	}
	books, err := s.store.ListBooks(r.Context(), sub)
	if err != nil {
		fail(w, err)
		return
	}
	feed := atomFeed{ID: "urn:lektionenplaner:feed", Title: "Lektionenpläne", Updated: s.now().UTC().Format(time.RFC3339)}
	if len(books) > 0 {
		feed.Updated = books[0].UpdatedAt
	}
	for _, b := range books {
		feed.Entries = append(feed.Entries, atomEntry{
			ID: "urn:lektionenplaner:" + b.ID, Title: b.Title, Updated: b.UpdatedAt,
			Link: atomLink{Rel: "http://opds-spec.org/acquisition", Type: "application/pdf",
				Href: "/opds/" + token + "/" + url.PathEscape(b.ID) + ".pdf"},
		})
	}
	w.Header().Set("Content-Type", "application/atom+xml;profile=opds-catalog;kind=acquisition")
	w.Write([]byte(xml.Header))
	xml.NewEncoder(w).Encode(feed)
}

func (s *server) handleBook(w http.ResponseWriter, r *http.Request) {
	sub, err := s.store.SubForToken(r.Context(), r.PathValue("token"))
	if err != nil {
		fail(w, err)
		return
	}
	id := strings.TrimSuffix(r.PathValue("file"), ".pdf")
	pdf, err := s.store.GetBook(r.Context(), sub, id)
	if err != nil {
		fail(w, err)
		return
	}
	w.Header().Set("Content-Type", "application/pdf")
	w.Header().Set("Content-Disposition", `attachment; filename="`+url.PathEscape(id)+`.pdf"`)
	w.Write(pdf)
}
