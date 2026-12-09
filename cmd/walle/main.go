// Command walle is the server of Walle the Worm: it serves the browser
// game and keeps the top-10 tables.
package main

import (
	"context"
	"crypto/tls"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"runtime"
	"syscall"

	"github.com/rom/walle-the-worm/internal/config"
	"github.com/rom/walle-the-worm/internal/harden"
	"github.com/rom/walle-the-worm/internal/scores"
	"github.com/rom/walle-the-worm/internal/server"
	"github.com/rom/walle-the-worm/web"
)

var version = "dev"

func main() {
	if err := run(os.Args[1:]); err != nil {
		fmt.Fprintln(os.Stderr, "walle:", err)
		os.Exit(1)
	}
}

func run(args []string) error {
	cfg, act, err := config.Load(args, os.Getenv, os.Stderr)
	if err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return nil
		}
		return err
	}
	if act.Version {
		fmt.Printf("walle %s (%s, %s/%s)\n", version, runtime.Version(), runtime.GOOS, runtime.GOARCH)
		return nil
	}
	if act.PrintConfig {
		return printConfig(cfg)
	}

	log := newLogger(cfg)
	if err := os.MkdirAll(cfg.DataDir, 0o700); err != nil {
		return err
	}
	if abs, err := filepath.Abs(cfg.DataDir); err == nil {
		cfg.DataDir = abs
	}
	store, err := scores.Open(scores.Options{
		Dir:             cfg.DataDir,
		PerTable:        cfg.Scores.PerTable,
		Difficulties:    config.Difficulties,
		MinRound:        cfg.Scores.MinRound.Duration,
		MaxRound:        cfg.Scores.MaxRound.Duration,
		PointsPerSecond: cfg.Scores.PointsPerSecond,
	})
	if err != nil {
		return fmt.Errorf("scores: %w", err)
	}
	srv, err := server.New(cfg, log, store, web.FS, version)
	if err != nil {
		return err
	}
	if act.CheckConfig {
		fmt.Println("configuration OK")
		return nil
	}

	// Open every listener before the sandbox forbids binding.
	ln, err := net.Listen("tcp", cfg.Addr())
	if err != nil {
		return err
	}
	var redirectLn net.Listener
	if cfg.TLS.RedirectPort != 0 {
		if redirectLn, err = net.Listen("tcp", cfg.RedirectAddr()); err != nil {
			return err
		}
	}

	rep, err := harden.Apply(policy(cfg))
	if err != nil {
		return err
	}
	rep.Log(log)

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	httpSrv := srv.HTTPServer(srv.Handler())
	errc := make(chan error, 2)
	scheme := "http"
	if srv.Certs() != nil {
		scheme = "https"
		go func() { errc <- httpSrv.Serve(tls.NewListener(ln, httpSrv.TLSConfig)) }()
		go srv.Certs().Watch(ctx, cfg.TLS.ReloadInterval.Duration)
	} else {
		go func() { errc <- httpSrv.Serve(ln) }()
	}
	var redirect *http.Server
	if redirectLn != nil {
		redirect = srv.HTTPServer(srv.RedirectHandler())
		redirect.TLSConfig = nil
		go func() { errc <- redirect.Serve(redirectLn) }()
		log.Info("redirecting HTTP to HTTPS", "addr", redirectLn.Addr().String())
	}
	log.Info("Walle the Worm is ready", "version", version, "url", scheme+"://"+displayAddr(ln.Addr()), "data", cfg.DataDir)

	hup := make(chan os.Signal, 1)
	signal.Notify(hup, syscall.SIGHUP)
	for {
		select {
		case <-hup:
			if c := srv.Certs(); c != nil {
				if err := c.Reload(); err != nil {
					log.Warn("certificate reload failed, keeping the old one", "err", err)
				}
			} else {
				log.Info("SIGHUP ignored (no TLS)")
			}
		case err := <-errc:
			if !errors.Is(err, http.ErrServerClosed) {
				return err
			}
		case <-ctx.Done():
			log.Info("shutting down")
			sctx, cancel := context.WithTimeout(context.Background(), cfg.ShutdownTimeout.Duration)
			defer cancel()
			if redirect != nil {
				_ = redirect.Shutdown(sctx)
			}
			return httpSrv.Shutdown(sctx)
		}
	}
}

func policy(cfg *config.Config) harden.Policy {
	h := cfg.Hardening
	p := harden.Policy{
		User: h.User, Group: h.Group,
		NoNewPrivs: h.NoNewPrivs, DropCapabilities: h.DropCapabilities,
		Landlock: h.Landlock, Seccomp: h.Seccomp, Strict: h.Strict,
		MaxFileSize: h.MaxFileSize,
		ReadWrite:   []string{cfg.DataDir},
		OwnPaths:    []string{cfg.DataDir},
	}
	addRO := func(path string) {
		if path == "" {
			return
		}
		p.ReadOnly = append(p.ReadOnly, path)
		if real, err := filepath.EvalSymlinks(path); err == nil && real != path {
			p.ReadOnly = append(p.ReadOnly, real)
		}
	}
	if cfg.TLSEnabled() {
		// Directories, not files: renewals replace the files.
		addRO(filepath.Dir(cfg.TLS.CertFile))
		addRO(filepath.Dir(cfg.TLS.KeyFile))
		if real, err := filepath.EvalSymlinks(cfg.TLS.CertFile); err == nil {
			addRO(filepath.Dir(real))
		}
		if real, err := filepath.EvalSymlinks(cfg.TLS.KeyFile); err == nil {
			addRO(filepath.Dir(real))
		}
	}
	addRO(cfg.TLS.ACMEWebroot)
	addRO(cfg.StaticDir)
	return p
}

func newLogger(cfg *config.Config) *slog.Logger {
	var lvl slog.Level
	_ = lvl.UnmarshalText([]byte(cfg.LogLevel))
	opts := &slog.HandlerOptions{Level: lvl}
	if cfg.LogFormat == "json" {
		return slog.New(slog.NewJSONHandler(os.Stderr, opts))
	}
	return slog.New(slog.NewTextHandler(os.Stderr, opts))
}

func displayAddr(a net.Addr) string {
	ta, ok := a.(*net.TCPAddr)
	if !ok {
		return a.String()
	}
	if ta.IP.IsUnspecified() {
		return net.JoinHostPort("localhost", fmt.Sprint(ta.Port))
	}
	return ta.String()
}

func printConfig(cfg *config.Config) error {
	b, err := json.MarshalIndent(cfg, "", "  ")
	if err != nil {
		return err
	}
	_, err = os.Stdout.Write(append(b, '\n'))
	return err
}
