package main

import (
	"context"
	"errors"
	"log"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"
)

func main() {
	cfg, err := loadConfig(os.Getenv)
	if err != nil {
		log.Fatal("config: ", err)
	}
	store, err := openStore(cfg.DBPath, cfg.DataKey)
	if err != nil {
		log.Fatal("store: ", err)
	}
	defer store.Close()

	discover, cancelDiscover := context.WithTimeout(context.Background(), 30*time.Second)
	auth, err := newAuthClient(discover, cfg)
	cancelDiscover()
	if err != nil {
		store.Close()
		log.Fatal("oidc discovery at ", cfg.Issuer, ": ", err)
	}
	s := &server{cfg: cfg, store: store, auth: auth, now: time.Now}
	srv := &http.Server{
		Addr:              cfg.Addr,
		Handler:           s.routes(),
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       2 * time.Minute,
		WriteTimeout:      2 * time.Minute,
		IdleTimeout:       2 * time.Minute,
	}

	go func() {
		slog.Info("listening", "addr", cfg.Addr)
		if err := srv.ListenAndServe(); !errors.Is(err, http.ErrServerClosed) {
			log.Fatal(err)
		}
	}()
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGTERM, os.Interrupt)
	defer stop()
	<-ctx.Done()
	shutdown, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := srv.Shutdown(shutdown); err != nil {
		slog.Error("shutdown", "err", err)
	}
}
