package main

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"time"
)

const (
	maxBody   = 25 << 20
	maxIDLen  = 100
	maxFuture = 5 * time.Minute
)

type server struct {
	cfg   Config
	store *Store
	auth  *authClient
	now   func() time.Time
}

// routes builds the full handler.
func (s *server) routes() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	})
	mux.HandleFunc("GET /auth/login", s.handleLogin)
	mux.HandleFunc("GET /auth/callback", s.handleCallback)
	mux.HandleFunc("POST /auth/logout", s.handleLogout)
	mux.HandleFunc("GET /api/me", s.authed(s.handleMe))
	mux.HandleFunc("GET /api/plans", s.authed(s.handleList))
	mux.HandleFunc("GET /api/plans/{id}", s.authed(s.handleGet))
	mux.HandleFunc("PUT /api/plans/{id}", s.authed(s.handlePut))
	mux.HandleFunc("DELETE /api/plans/{id}", s.authed(s.handleDelete))
	mux.HandleFunc("GET /api/opds/token", s.authed(s.handleFeedToken))
	mux.HandleFunc("POST /api/opds/token", s.authed(s.handleRotateToken))
	mux.HandleFunc("PUT /api/opds/{id}", s.authed(s.handlePutBook))
	mux.HandleFunc("GET /opds/{token}", s.handleFeed)
	mux.HandleFunc("GET /opds/{token}/{file}", s.handleBook)
	return s.cors(mux)
}

// cors adds CORS headers for /api/* and /auth/logout, answers preflights, and
// rejects unsafe-method requests whose Origin is not the frontend (CSRF).
func (s *server) cors(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasPrefix(r.URL.Path, "/api/") && r.URL.Path != "/auth/logout" {
			next.ServeHTTP(w, r)
			return
		}
		origin := r.Header.Get("Origin")
		ok := origin == s.cfg.FrontendOrigin
		w.Header().Add("Vary", "Origin")
		if ok {
			h := w.Header()
			h.Set("Access-Control-Allow-Origin", origin)
			h.Set("Access-Control-Allow-Credentials", "true")
		}
		if r.Method == http.MethodOptions {
			if ok {
				h := w.Header()
				h.Set("Access-Control-Allow-Methods", "GET, PUT, DELETE, POST, OPTIONS")
				h.Set("Access-Control-Allow-Headers", "Content-Type")
				h.Set("Access-Control-Max-Age", "600")
			}
			w.WriteHeader(http.StatusNoContent)
			return
		}
		switch r.Method {
		case http.MethodGet, http.MethodHead:
		default:
			if !ok {
				http.Error(w, "forbidden", http.StatusForbidden)
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}

func (s *server) authed(h func(http.ResponseWriter, *http.Request, Session)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		sess, ok := readSession(r, s.cfg.SessionKey, s.now())
		if !ok {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		h(w, r, sess)
	}
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	json.NewEncoder(w).Encode(v)
}

func fail(w http.ResponseWriter, err error) {
	if errors.Is(err, errNotFound) {
		http.Error(w, "not found", http.StatusNotFound)
		return
	}
	http.Error(w, "internal error", http.StatusInternalServerError)
}

func (s *server) handleMe(w http.ResponseWriter, r *http.Request, sess Session) {
	writeJSON(w, http.StatusOK, struct {
		Sub  string `json:"sub"`
		Name string `json:"name"`
	}{sess.Sub, sess.Name})
}

func (s *server) handleList(w http.ResponseWriter, r *http.Request, sess Session) {
	plans, err := s.store.List(r.Context(), sess.Sub)
	if err != nil {
		fail(w, err)
		return
	}
	if plans == nil {
		plans = []PlanMeta{}
	}
	writeJSON(w, http.StatusOK, plans)
}

func (s *server) handleGet(w http.ResponseWriter, r *http.Request, sess Session) {
	plan, err := s.store.Get(r.Context(), sess.Sub, r.PathValue("id"))
	if err != nil {
		fail(w, err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Write(plan)
}

// checkTime parses an RFC 3339 timestamp and rejects ones too far in the future.
func (s *server) checkTime(v string) bool {
	t, err := time.Parse(time.RFC3339Nano, v)
	return err == nil && !t.After(s.now().Add(maxFuture))
}

func (s *server) handlePut(w http.ResponseWriter, r *http.Request, sess Session) {
	id := r.PathValue("id")
	if len(id) > maxIDLen {
		http.Error(w, "id too long", http.StatusBadRequest)
		return
	}
	body, ok := readBody(w, r)
	if !ok {
		return
	}
	var p struct {
		SchemaVersion int
		ID            string
		UpdatedAt     string
	}
	if json.Unmarshal(body, &p) != nil || p.SchemaVersion != 1 || p.ID != id || !s.checkTime(p.UpdatedAt) {
		http.Error(w, "invalid plan", http.StatusBadRequest)
		return
	}
	cur, ok, err := s.store.Put(r.Context(), sess.Sub, id, p.UpdatedAt, body)
	s.finish(w, cur, ok, err)
}

// readBody reads at most maxBody bytes, answering 413/400 itself on failure.
func readBody(w http.ResponseWriter, r *http.Request) ([]byte, bool) {
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxBody))
	if err != nil {
		var mbe *http.MaxBytesError
		if errors.As(err, &mbe) {
			http.Error(w, "too large", http.StatusRequestEntityTooLarge)
		} else {
			http.Error(w, "bad request", http.StatusBadRequest)
		}
		return nil, false
	}
	return body, true
}

func (s *server) handleDelete(w http.ResponseWriter, r *http.Request, sess Session) {
	id, at := r.PathValue("id"), r.URL.Query().Get("at")
	if len(id) > maxIDLen || !s.checkTime(at) {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	cur, ok, err := s.store.Delete(r.Context(), sess.Sub, id, at)
	s.finish(w, cur, ok, err)
}

func (s *server) finish(w http.ResponseWriter, cur PlanMeta, ok bool, err error) {
	switch {
	case err != nil:
		fail(w, err)
	case !ok:
		writeJSON(w, http.StatusConflict, cur)
	default:
		w.WriteHeader(http.StatusNoContent)
	}
}
