package server

import (
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"github.com/rom/walle-the-worm/internal/config"
	"github.com/rom/walle-the-worm/internal/scores"
)

func newServer(t *testing.T, args ...string) (*Server, http.Handler) {
	t.Helper()
	cfg, _, err := config.Load(append([]string{"-data-dir", t.TempDir(), "-min-round", "0s"}, args...), func(string) string { return "" }, io.Discard)
	if err != nil {
		t.Fatal(err)
	}
	st, err := scores.Open(scores.Options{Dir: cfg.DataDir, PerTable: 10, Difficulties: config.Difficulties,
		MinRound: cfg.Scores.MinRound.Duration, MaxRound: time.Hour, PointsPerSecond: cfg.Scores.PointsPerSecond})
	if err != nil {
		t.Fatal(err)
	}
	web := fstest.MapFS{
		"index.html":    {Data: []byte("<!doctype html><title>x</title>" + strings.Repeat(" ", 2000))},
		"js/main.js":    {Data: []byte("console.log(1)")},
		"fonts/a.woff2": {Data: []byte("font")},
	}
	s, err := New(cfg, slog.New(slog.NewTextHandler(io.Discard, nil)), st, web, "test")
	if err != nil {
		t.Fatal(err)
	}
	return s, s.Handler()
}

func do(h http.Handler, method, path, body string, hdr map[string]string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, path, strings.NewReader(body))
	r.RemoteAddr = "192.0.2.1:1234"
	for k, v := range hdr {
		r.Header.Set(k, v)
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	return w
}

var jsonHdr = map[string]string{"Content-Type": "application/json"}

func TestStaticAndHeaders(t *testing.T) {
	_, h := newServer(t)
	w := do(h, "GET", "/", "", map[string]string{"Accept-Encoding": "gzip"})
	if w.Code != 200 || w.Header().Get("Content-Encoding") != "gzip" {
		t.Fatalf("index: %d %v", w.Code, w.Header())
	}
	csp := w.Header().Get("Content-Security-Policy")
	for _, want := range []string{"default-src 'self'", "frame-ancestors 'self'", "object-src 'none'"} {
		if !strings.Contains(csp, want) {
			t.Errorf("CSP lacks %q: %s", want, csp)
		}
	}
	if w.Header().Get("X-Content-Type-Options") != "nosniff" || w.Header().Get("X-Frame-Options") != "SAMEORIGIN" {
		t.Errorf("headers: %v", w.Header())
	}
	etag := w.Header().Get("ETag")
	if w := do(h, "GET", "/", "", map[string]string{"If-None-Match": etag}); w.Code != 304 {
		t.Errorf("etag: %d", w.Code)
	}
	if w := do(h, "GET", "/js/main.js", "", nil); !strings.HasPrefix(w.Header().Get("Content-Type"), "text/javascript") {
		t.Errorf("js type %q", w.Header().Get("Content-Type"))
	}
	if w := do(h, "GET", "/../../etc/passwd", "", nil); w.Code == 200 {
		t.Errorf("traversal: %d", w.Code)
	}
	if w := do(h, "POST", "/", "", nil); w.Code != 405 {
		t.Errorf("POST /: %d", w.Code)
	}
	if w := do(h, "GET", "/healthz", "", nil); w.Code != 200 {
		t.Errorf("healthz %d", w.Code)
	}
}

func TestFrameAncestors(t *testing.T) {
	_, h := newServer(t, "-frame-ancestors", "https://arcade.example.com")
	w := do(h, "GET", "/", "", nil)
	if !strings.Contains(w.Header().Get("Content-Security-Policy"), "frame-ancestors 'self' https://arcade.example.com") || w.Header().Get("X-Frame-Options") != "" {
		t.Fatalf("headers %v", w.Header())
	}
}

func TestRoundAndSubmit(t *testing.T) {
	_, h := newServer(t)
	w := do(h, "POST", "/api/round", `{"difficulty":"hard"}`, jsonHdr)
	if w.Code != 200 {
		t.Fatalf("round: %d %s", w.Code, w.Body)
	}
	var r struct{ Token string }
	json.Unmarshal(w.Body.Bytes(), &r)
	body := `{"name":"Ada","score":120,"level":2,"difficulty":"hard","length":9,"fruits":5,"completed":false,"token":"` + r.Token + `"}`
	w = do(h, "POST", "/api/scores", body, jsonHdr)
	if w.Code != 201 || !strings.Contains(w.Body.String(), `"rank":1`) {
		t.Fatalf("submit: %d %s", w.Code, w.Body)
	}
	w = do(h, "POST", "/api/scores", body, jsonHdr)
	if w.Code != 422 {
		t.Fatalf("token reuse: %d", w.Code)
	}
	w = do(h, "GET", "/api/scores?difficulty=all", "", nil)
	if !strings.Contains(w.Body.String(), `"name":"Ada"`) || !strings.Contains(w.Body.String(), `"difficulty":"hard"`) {
		t.Fatalf("all: %s", w.Body)
	}
	w = do(h, "GET", "/api/scores?difficulty=normal", "", nil)
	if !strings.Contains(w.Body.String(), `"scores":[]`) {
		t.Fatalf("empty table: %s", w.Body)
	}
	if w := do(h, "GET", "/api/scores?difficulty=nope", "", nil); w.Code != 400 {
		t.Fatalf("bad difficulty %d", w.Code)
	}
	if w := do(h, "GET", "/api/scores/tables", "", nil); w.Code != 200 || !strings.Contains(w.Body.String(), `"super-easy"`) {
		t.Fatalf("tables %d %s", w.Code, w.Body)
	}
}

func TestWriteProtection(t *testing.T) {
	_, h := newServer(t)
	if w := do(h, "POST", "/api/round", `{"difficulty":"hard"}`, nil); w.Code != 415 {
		t.Errorf("no content type: %d", w.Code)
	}
	if w := do(h, "POST", "/api/round", `{"difficulty":"hard"}`, map[string]string{"Content-Type": "application/json", "Origin": "https://evil.example"}); w.Code != 403 {
		t.Errorf("cross origin: %d", w.Code)
	}
	if w := do(h, "POST", "/api/round", `{"difficulty":"hard"}`, map[string]string{"Content-Type": "application/json", "Sec-Fetch-Site": "cross-site"}); w.Code != 403 {
		t.Errorf("cross site: %d", w.Code)
	}
	if w := do(h, "POST", "/api/round", `{"difficulty":"hard","x":1}`, jsonHdr); w.Code != 400 {
		t.Errorf("unknown field: %d", w.Code)
	}
	if w := do(h, "POST", "/api/round", `{"difficulty":"`+strings.Repeat("a", 5000)+`"}`, jsonHdr); w.Code != 400 {
		t.Errorf("big body: %d", w.Code)
	}
	if w := do(h, "POST", "/api/scores", `{"name":"<b>","score":1,"level":1,"difficulty":"hard","token":"x"}`, jsonHdr); w.Code != 400 {
		t.Errorf("bad name: %d", w.Code)
	}
}

func TestRateLimit(t *testing.T) {
	_, h := newServer(t, "-rate-limit", "1", "-rate-burst", "3")
	codes := []int{}
	for i := 0; i < 5; i++ {
		codes = append(codes, do(h, "POST", "/api/round", `{"difficulty":"easy"}`, jsonHdr).Code)
	}
	if codes[2] != 200 || codes[3] != 429 {
		t.Fatalf("codes %v", codes)
	}
}

func TestClientIP(t *testing.T) {
	s, _ := newServer(t, "-trusted-proxies", "127.0.0.1/32")
	r := httptest.NewRequest("GET", "/", nil)
	r.RemoteAddr = "127.0.0.1:5000"
	r.Header.Set("X-Forwarded-For", "203.0.113.9, 198.51.100.7")
	if got := s.clientIP(r).String(); got != "198.51.100.7" {
		t.Fatalf("trusted proxy: %s", got)
	}
	r.RemoteAddr = "192.0.2.5:5000"
	if got := s.clientIP(r).String(); got != "192.0.2.5" {
		t.Fatalf("untrusted peer: %s", got)
	}
}

func TestRedirect(t *testing.T) {
	dir := t.TempDir()
	s, _ := newServer(t, "-acme-webroot", dir)
	s.cfg.Port = 8443
	h := s.RedirectHandler()
	w := do(h, "GET", "http://game.example.com/play?x=1", "", nil)
	if w.Code != 301 || w.Header().Get("Location") != "https://game.example.com:8443/play?x=1" {
		t.Fatalf("redirect %d %s", w.Code, w.Header().Get("Location"))
	}
	s.cfg.TLS.PublicPort = 443 // port forwarding 443 -> 8443
	if w := do(s.RedirectHandler(), "GET", "http://game.example.com/", "", nil); w.Header().Get("Location") != "https://game.example.com/" {
		t.Fatalf("public port redirect %s", w.Header().Get("Location"))
	}
	if w := do(h, "GET", "/.well-known/acme-challenge/..%2f..%2fetc", "", nil); w.Code == 200 {
		t.Fatalf("challenge traversal %d", w.Code)
	}
}
