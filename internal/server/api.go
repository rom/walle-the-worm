package server

import (
	"encoding/json"
	"errors"
	"io"
	"math"
	"mime"
	"net/http"
	"net/netip"
	"net/url"
	"strconv"
	"sync"
	"time"

	"github.com/rom/walle-the-worm/internal/config"
	"github.com/rom/walle-the-worm/internal/scores"
)

const maxBody = 4 << 10

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]any{"error": msg})
}

func (s *Server) apiConfig(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"title":             s.cfg.Game.Title,
		"version":           s.version,
		"difficulties":      config.Difficulties,
		"defaultDifficulty": s.cfg.Game.DefaultDifficulty,
		"defaultTheme":      s.cfg.Game.DefaultTheme,
		"unlockAll":         s.cfg.Game.UnlockAll,
		"music":             s.cfg.Game.Music,
		"sounds":            s.cfg.Game.Sounds,
		"levels":            scores.MaxLevel,
		"perTable":          s.cfg.Scores.PerTable,
	})
}

// apiScores returns one table ({"difficulty": d, "scores": [...]}). With
// difficulty=all, all tables merged and sorted (used by the arcade hall of
// fame).
func (s *Server) apiScores(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	d := q.Get("difficulty")
	if d == "" {
		d = s.cfg.Game.DefaultDifficulty
	}
	limit := s.cfg.Scores.PerTable
	if l := q.Get("limit"); l != "" {
		n, err := strconv.Atoi(l)
		if err != nil || n < 1 {
			writeError(w, http.StatusBadRequest, "bad limit")
			return
		}
		limit = n
	}
	var list []scores.Entry
	if d == "all" {
		list = s.store.All()
		limit = min(limit, s.cfg.Scores.PerTable*len(config.Difficulties))
		if q.Get("limit") == "" {
			limit = s.cfg.Scores.PerTable * len(config.Difficulties)
		}
	} else {
		var ok bool
		if list, ok = s.store.Table(d); !ok {
			writeError(w, http.StatusBadRequest, "unknown difficulty")
			return
		}
	}
	if len(list) > limit {
		list = list[:limit]
	}
	if list == nil {
		list = []scores.Entry{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"difficulty": d, "scores": list})
}

func (s *Server) apiTables(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{"difficulties": config.Difficulties, "tables": s.store.Tables()})
}

// checkWrite enforces the rules every state-changing request must follow:
// same origin, a JSON body of bounded size and the rate limit.
func (s *Server) checkWrite(w http.ResponseWriter, r *http.Request, v any) bool {
	if o := r.Header.Get("Origin"); o != "" {
		u, err := url.Parse(o)
		if err != nil || u.Host != r.Host {
			writeError(w, http.StatusForbidden, "cross-origin request")
			return false
		}
	}
	if site := r.Header.Get("Sec-Fetch-Site"); site != "" && site != "same-origin" && site != "none" {
		writeError(w, http.StatusForbidden, "cross-site request")
		return false
	}
	if mt, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type")); mt != "application/json" {
		writeError(w, http.StatusUnsupportedMediaType, "expected application/json")
		return false
	}
	if !s.limiter.allow(s.clientIP(r)) {
		w.Header().Set("Retry-After", "10")
		writeError(w, http.StatusTooManyRequests, "slow down")
		return false
	}
	dec := json.NewDecoder(io.LimitReader(r.Body, maxBody+1))
	dec.DisallowUnknownFields()
	if err := dec.Decode(v); err != nil {
		writeError(w, http.StatusBadRequest, "bad request body")
		return false
	}
	return true
}

func (s *Server) apiRound(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Difficulty string `json:"difficulty"`
		Level      int    `json:"level"`
	}
	if !s.checkWrite(w, r, &req) {
		return
	}
	tok, err := s.store.NewRound(req.Difficulty)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"token": tok})
}

func (s *Server) apiSubmit(w http.ResponseWriter, r *http.Request) {
	var sub scores.Submission
	if !s.checkWrite(w, r, &sub) {
		return
	}
	res, err := s.store.Submit(sub)
	switch {
	case errors.Is(err, scores.ErrName), errors.Is(err, scores.ErrDifficulty):
		writeError(w, http.StatusBadRequest, err.Error())
		return
	case errors.Is(err, scores.ErrToken), errors.Is(err, scores.ErrImplausible):
		s.log.Warn("score rejected", "err", err, "client", s.clientIP(r).String(), "score", sub.Score, "level", sub.Level)
		writeError(w, http.StatusUnprocessableEntity, err.Error())
		return
	case err != nil:
		s.log.Error("saving scores", "err", err)
		writeError(w, http.StatusInternalServerError, "could not save the score")
		return
	}
	if res.Rank > 0 {
		s.log.Info("new high score", "name", sub.Name, "score", sub.Score, "difficulty", sub.Difficulty, "rank", res.Rank)
	}
	status := http.StatusOK
	if res.Rank > 0 {
		status = http.StatusCreated
	}
	writeJSON(w, status, map[string]any{"accepted": res.Rank > 0, "rank": res.Rank, "difficulty": sub.Difficulty, "scores": res.Table})
}

// --- rate limiting -------------------------------------------------------------

type bucket struct {
	tokens float64
	last   time.Time
}

type limiter struct {
	mu      sync.Mutex
	rate    float64 // tokens per second
	burst   float64
	buckets map[netip.Addr]*bucket
	sweep   time.Time
	now     func() time.Time
}

func newLimiter(rate, burst float64) *limiter {
	return &limiter{rate: rate, burst: burst, buckets: map[netip.Addr]*bucket{}, now: time.Now}
}

func (l *limiter) allow(ip netip.Addr) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := l.now()
	if now.Sub(l.sweep) > time.Minute {
		for k, b := range l.buckets {
			if now.Sub(b.last).Seconds()*l.rate >= l.burst {
				delete(l.buckets, k)
			}
		}
		l.sweep = now
	}
	b := l.buckets[ip]
	if b == nil {
		if len(l.buckets) > 100000 { // memory bound under address floods
			return false
		}
		b = &bucket{tokens: l.burst, last: now}
		l.buckets[ip] = b
	}
	b.tokens = math.Min(l.burst, b.tokens+now.Sub(b.last).Seconds()*l.rate)
	b.last = now
	if b.tokens < 1 {
		return false
	}
	b.tokens--
	return true
}
