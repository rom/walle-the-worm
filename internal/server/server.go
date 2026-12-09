// Package server is the HTTP(S) front of the game: the embedded web
// client, the score API, security headers, rate limits and TLS with
// certificate hot reload.
package server

import (
	"bytes"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"crypto/tls"
	"encoding/hex"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"mime"
	"net"
	"net/http"
	"net/netip"
	"os"
	"path"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/rom/walle-the-worm/internal/config"
	"github.com/rom/walle-the-worm/internal/scores"
)

// Server serves the game.
type Server struct {
	cfg     *config.Config
	log     *slog.Logger
	store   *scores.Store
	static  http.Handler
	limiter *limiter
	certs   *CertHolder
	version string
	csp     string
}

// New creates the server. web is the embedded client (ignored when
// cfg.StaticDir is set).
func New(cfg *config.Config, log *slog.Logger, store *scores.Store, web fs.FS, version string) (*Server, error) {
	s := &Server{cfg: cfg, log: log, store: store, version: version,
		limiter: newLimiter(cfg.RateLimit.PerMinute/60, float64(cfg.RateLimit.Burst))}
	if cfg.StaticDir != "" {
		s.static = http.FileServer(http.Dir(cfg.StaticDir))
	} else {
		h, err := newEmbedded(web)
		if err != nil {
			return nil, err
		}
		s.static = h
	}
	fa := []string{"'self'"}
	fa = append(fa, cfg.FrameAncestors...)
	s.csp = strings.Join([]string{
		"default-src 'self'",
		"script-src 'self'",
		"style-src 'self'",
		"img-src 'self' data: blob:",
		"font-src 'self'",
		"connect-src 'self'",
		"media-src 'self' blob:",
		"worker-src 'self'",
		"manifest-src 'self'",
		"object-src 'none'",
		"base-uri 'none'",
		"form-action 'self'",
		"frame-ancestors " + strings.Join(fa, " "),
	}, "; ")
	if cfg.TLSEnabled() {
		c, err := NewCertHolder(cfg.TLS.CertFile, cfg.TLS.KeyFile, log)
		if err != nil {
			return nil, err
		}
		s.certs = c
	}
	return s, nil
}

// Certs returns the certificate holder (nil without TLS).
func (s *Server) Certs() *CertHolder { return s.certs }

// Handler returns the main HTTP handler.
func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", s.health)
	mux.HandleFunc("GET /api/config", s.apiConfig)
	mux.HandleFunc("GET /api/scores", s.apiScores)
	mux.HandleFunc("GET /api/scores/tables", s.apiTables)
	mux.HandleFunc("POST /api/round", s.apiRound)
	mux.HandleFunc("POST /api/scores", s.apiSubmit)
	mux.Handle("/api/", http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		writeError(w, http.StatusNotFound, "not found")
	}))
	mux.Handle("/", http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			w.Header().Set("Allow", "GET, HEAD")
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		s.static.ServeHTTP(w, r)
	}))
	var h http.Handler = mux
	h = s.headers(h)
	if s.cfg.AccessLog {
		h = s.accessLog(h)
	}
	return recoverer(h, s.log)
}

// RedirectHandler returns the handler of the plain HTTP listener: ACME
// http-01 challenges are served from the webroot, everything else is
// redirected to HTTPS.
func (s *Server) RedirectHandler() http.Handler {
	mux := http.NewServeMux()
	if s.cfg.TLS.ACMEWebroot != "" {
		dir := filepath.Join(s.cfg.TLS.ACMEWebroot, ".well-known", "acme-challenge")
		mux.Handle("GET /.well-known/acme-challenge/", http.StripPrefix("/.well-known/acme-challenge/",
			http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				name := r.URL.Path
				if name == "" || strings.ContainsAny(name, "/\\") || strings.HasPrefix(name, ".") {
					http.NotFound(w, r)
					return
				}
				w.Header().Set("Content-Type", "text/plain")
				http.ServeFile(w, r, filepath.Join(dir, name))
			})))
	}
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		host := r.Host
		if h, _, err := net.SplitHostPort(host); err == nil {
			host = h
		}
		if host == "" || strings.ContainsAny(host, "/\\@") {
			http.Error(w, "bad host", http.StatusBadRequest)
			return
		}
		port := s.cfg.Port
		if s.cfg.TLS.PublicPort != 0 {
			port = s.cfg.TLS.PublicPort
		}
		if port != 443 {
			host = net.JoinHostPort(host, fmt.Sprint(port))
		} else if strings.Contains(host, ":") {
			host = "[" + host + "]"
		}
		target := "https://" + host + r.URL.RequestURI()
		http.Redirect(w, r, target, http.StatusMovedPermanently)
	})
	return recoverer(mux, s.log)
}

// HTTPServer returns a configured http.Server for h.
func (s *Server) HTTPServer(h http.Handler) *http.Server {
	srv := &http.Server{
		Handler:           h,
		ReadTimeout:       s.cfg.ReadTimeout.Duration,
		ReadHeaderTimeout: min(s.cfg.ReadTimeout.Duration, 5*time.Second),
		WriteTimeout:      s.cfg.WriteTimeout.Duration,
		IdleTimeout:       s.cfg.IdleTimeout.Duration,
		MaxHeaderBytes:    s.cfg.MaxHeaderBytes,
		ErrorLog:          slog.NewLogLogger(s.log.Handler(), slog.LevelDebug),
	}
	if s.certs != nil {
		srv.TLSConfig = &tls.Config{
			MinVersion:       tls.VersionTLS12,
			GetCertificate:   s.certs.Get,
			CurvePreferences: []tls.CurveID{tls.X25519MLKEM768, tls.X25519, tls.CurveP256},
			CipherSuites: []uint16{ // TLS 1.2 only; 1.3 suites are not configurable
				tls.TLS_ECDHE_ECDSA_WITH_AES_128_GCM_SHA256, tls.TLS_ECDHE_RSA_WITH_AES_128_GCM_SHA256,
				tls.TLS_ECDHE_ECDSA_WITH_AES_256_GCM_SHA384, tls.TLS_ECDHE_RSA_WITH_AES_256_GCM_SHA384,
				tls.TLS_ECDHE_ECDSA_WITH_CHACHA20_POLY1305, tls.TLS_ECDHE_RSA_WITH_CHACHA20_POLY1305,
			},
			NextProtos: []string{"h2", "http/1.1"},
		}
	}
	return srv
}

func (s *Server) health(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	_, _ = w.Write([]byte("ok\n"))
}

// headers sets the security headers of every response.
func (s *Server) headers(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("Content-Security-Policy", s.csp)
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("Cross-Origin-Resource-Policy", "same-origin")
		h.Set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), hid=(), interest-cohort=()")
		if len(s.cfg.FrameAncestors) == 0 {
			h.Set("X-Frame-Options", "SAMEORIGIN")
		}
		if r.TLS != nil && s.cfg.TLS.HSTS {
			h.Set("Strict-Transport-Security", "max-age=31536000")
		}
		next.ServeHTTP(w, r)
	})
}

type statusWriter struct {
	http.ResponseWriter
	status int
	n      int
}

func (w *statusWriter) WriteHeader(c int) { w.status = c; w.ResponseWriter.WriteHeader(c) }
func (w *statusWriter) Write(b []byte) (int, error) {
	if w.status == 0 {
		w.status = 200
	}
	n, err := w.ResponseWriter.Write(b)
	w.n += n
	return n, err
}

func (s *Server) accessLog(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		t := time.Now()
		sw := &statusWriter{ResponseWriter: w}
		next.ServeHTTP(sw, r)
		s.log.Info("request", "method", r.Method, "path", r.URL.Path, "status", sw.status,
			"bytes", sw.n, "client", s.clientIP(r).String(), "dur", time.Since(t).Round(time.Microsecond))
	})
}

func recoverer(next http.Handler, log *slog.Logger) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if v := recover(); v != nil {
				if v == http.ErrAbortHandler {
					panic(v)
				}
				log.Error("panic", "path", r.URL.Path, "err", v)
				http.Error(w, "internal error", http.StatusInternalServerError)
			}
		}()
		next.ServeHTTP(w, r)
	})
}

// clientIP returns the address of the player. X-Forwarded-For is used only
// when the direct peer is a trusted proxy; then the rightmost address that
// is not itself a trusted proxy wins.
func (s *Server) clientIP(r *http.Request) netip.Addr {
	ap, err := netip.ParseAddrPort(r.RemoteAddr)
	if err != nil {
		return netip.Addr{}
	}
	ip := ap.Addr().Unmap()
	if !s.cfg.Trusted(ip) {
		return ip
	}
	parts := strings.Split(strings.Join(r.Header.Values("X-Forwarded-For"), ","), ",")
	for i := len(parts) - 1; i >= 0; i-- {
		a, err := netip.ParseAddr(strings.TrimSpace(parts[i]))
		if err != nil {
			break
		}
		a = a.Unmap()
		if !s.cfg.Trusted(a) {
			return a
		}
		ip = a
	}
	return ip
}

// --- embedded static files ----------------------------------------------------

type asset struct {
	body  []byte
	gz    []byte
	etag  string
	ctype string
}

type embedded struct {
	files map[string]*asset
}

func newEmbedded(root fs.FS) (*embedded, error) {
	e := &embedded{files: map[string]*asset{}}
	err := fs.WalkDir(root, ".", func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() || strings.HasSuffix(p, ".go") {
			return err
		}
		b, err := fs.ReadFile(root, p)
		if err != nil {
			return err
		}
		sum := sha256.Sum256(b)
		a := &asset{body: b, etag: `"` + hex.EncodeToString(sum[:12]) + `"`}
		a.ctype = mime.TypeByExtension(path.Ext(p))
		switch path.Ext(p) {
		case ".js", ".mjs":
			a.ctype = "text/javascript; charset=utf-8"
		case ".webmanifest":
			a.ctype = "application/manifest+json"
		case ".woff2":
			a.ctype = "font/woff2"
		case ".svg":
			a.ctype = "image/svg+xml"
		}
		if a.ctype == "" {
			a.ctype = "application/octet-stream"
		}
		if compressible(a.ctype) && len(b) > 512 {
			var buf bytes.Buffer
			zw, _ := gzip.NewWriterLevel(&buf, gzip.BestCompression)
			zw.Write(b)
			zw.Close()
			if buf.Len() < len(b) {
				a.gz = buf.Bytes()
			}
		}
		e.files["/"+p] = a
		return nil
	})
	if err != nil {
		return nil, err
	}
	if e.files["/index.html"] == nil {
		return nil, errors.New("embedded web client has no index.html")
	}
	return e, nil
}

func compressible(ct string) bool {
	return strings.HasPrefix(ct, "text/") || strings.Contains(ct, "javascript") || strings.Contains(ct, "json") || strings.Contains(ct, "svg")
}

func (e *embedded) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	p := path.Clean("/" + r.URL.Path)
	if strings.HasSuffix(p, "/") || p == "/" {
		p += "index.html"
	}
	p = strings.Replace(p, "//", "/", -1)
	a := e.files[p]
	if a == nil {
		http.NotFound(w, r)
		return
	}
	h := w.Header()
	h.Set("Content-Type", a.ctype)
	h.Set("ETag", a.etag)
	h.Add("Vary", "Accept-Encoding")
	if strings.HasPrefix(p, "/fonts/") {
		h.Set("Cache-Control", "public, max-age=604800")
	} else {
		h.Set("Cache-Control", "no-cache")
	}
	if inm := r.Header.Get("If-None-Match"); inm != "" && strings.Contains(inm, a.etag) {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	body := a.body
	if a.gz != nil && strings.Contains(r.Header.Get("Accept-Encoding"), "gzip") {
		h.Set("Content-Encoding", "gzip")
		body = a.gz
	}
	h.Set("Content-Length", fmt.Sprint(len(body)))
	if r.Method == http.MethodHead {
		return
	}
	_, _ = w.Write(body)
}

// --- TLS certificate hot reload ------------------------------------------------

// CertHolder keeps the current certificate and reloads it on request.
type CertHolder struct {
	certFile, keyFile string
	log               *slog.Logger
	mu                sync.RWMutex
	cert              *tls.Certificate
	modCert, modKey   time.Time
}

// NewCertHolder loads the key pair.
func NewCertHolder(certFile, keyFile string, log *slog.Logger) (*CertHolder, error) {
	c := &CertHolder{certFile: certFile, keyFile: keyFile, log: log}
	if err := c.Reload(); err != nil {
		return nil, err
	}
	return c, nil
}

// Reload reads the key pair again. The old certificate stays in use when
// the new files are broken.
func (c *CertHolder) Reload() error {
	mc, mk := modTime(c.certFile), modTime(c.keyFile)
	kp, err := tls.LoadX509KeyPair(c.certFile, c.keyFile)
	if err != nil {
		return fmt.Errorf("tls: %w", err)
	}
	c.mu.Lock()
	c.cert, c.modCert, c.modKey = &kp, mc, mk
	c.mu.Unlock()
	if kp.Leaf != nil {
		c.log.Info("certificate loaded", "subject", kp.Leaf.Subject.String(), "names", kp.Leaf.DNSNames, "expires", kp.Leaf.NotAfter.Format(time.DateOnly))
	}
	return nil
}

// Changed reports whether the files changed since the last load.
func (c *CertHolder) Changed() bool {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return !modTime(c.certFile).Equal(c.modCert) || !modTime(c.keyFile).Equal(c.modKey)
}

// Get implements tls.Config.GetCertificate.
func (c *CertHolder) Get(*tls.ClientHelloInfo) (*tls.Certificate, error) {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return c.cert, nil
}

// Watch reloads the certificate every interval when its files changed,
// until ctx ends.
func (c *CertHolder) Watch(ctx context.Context, interval time.Duration) {
	if interval <= 0 {
		return
	}
	t := time.NewTicker(interval)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			if c.Changed() {
				if err := c.Reload(); err != nil {
					c.log.Warn("certificate reload failed, keeping the old one", "err", err)
				}
			}
		}
	}
}

func modTime(p string) time.Time {
	st, err := os.Stat(p)
	if err != nil {
		return time.Time{}
	}
	return st.ModTime()
}
