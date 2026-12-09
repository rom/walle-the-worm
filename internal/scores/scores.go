// Package scores keeps the top-N high score table of every difficulty and
// issues round tokens used to check submitted scores for plausibility.
//
// The tables live in memory and are written to DIR/scores.json (atomic
// rename, fsync) after every change. The round secret is kept in
// DIR/round.key so that tokens survive a restart.
package scores

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"
)

// MaxLevel is the number of levels of the game.
const MaxLevel = 30

// Entry is one line of a high score table.
type Entry struct {
	Name       string    `json:"name"`
	Score      int64     `json:"score"`
	Level      int       `json:"level"`
	Difficulty string    `json:"difficulty"`
	Length     int       `json:"length,omitempty"`
	Fruits     int       `json:"fruits,omitempty"`
	Completed  bool      `json:"completed,omitempty"`
	Seconds    int       `json:"seconds,omitempty"`
	Date       time.Time `json:"date"`
}

// Submission is a finished round sent by a client.
type Submission struct {
	Name       string `json:"name"`
	Score      int64  `json:"score"`
	Level      int    `json:"level"`
	Difficulty string `json:"difficulty"`
	Length     int    `json:"length"`
	Fruits     int    `json:"fruits"`
	Completed  bool   `json:"completed"`
	Token      string `json:"token"`
}

// Options configure a Store.
type Options struct {
	Dir             string
	PerTable        int
	Difficulties    []string
	MinRound        time.Duration
	MaxRound        time.Duration
	PointsPerSecond float64
	Now             func() time.Time
}

// Store is the set of high score tables. It is safe for concurrent use.
type Store struct {
	opt    Options
	mu     sync.Mutex
	tables map[string][]Entry
	used   map[string]time.Time // nonce -> expiry of used round tokens
	secret []byte
}

// Errors returned by Submit.
var (
	ErrName        = errors.New("name must be 1-16 letters, digits, spaces, '-', '_' or '.'")
	ErrDifficulty  = errors.New("unknown difficulty")
	ErrToken       = errors.New("invalid or expired round token")
	ErrImplausible = errors.New("score is not plausible for this round")
)

type file struct {
	Version int                `json:"version"`
	Tables  map[string][]Entry `json:"tables"`
}

// Open loads (or creates) the store in opt.Dir.
func Open(opt Options) (*Store, error) {
	if opt.Now == nil {
		opt.Now = time.Now
	}
	if opt.PerTable <= 0 {
		opt.PerTable = 10
	}
	if err := os.MkdirAll(opt.Dir, 0o700); err != nil {
		return nil, err
	}
	s := &Store{opt: opt, tables: map[string][]Entry{}, used: map[string]time.Time{}}
	for _, d := range opt.Difficulties {
		s.tables[d] = []Entry{}
	}
	b, err := os.ReadFile(s.path())
	switch {
	case errors.Is(err, os.ErrNotExist):
	case err != nil:
		return nil, err
	default:
		var f file
		if err := json.Unmarshal(b, &f); err != nil {
			return nil, fmt.Errorf("%s: %w", s.path(), err)
		}
		for d, list := range f.Tables {
			if _, ok := s.tables[d]; !ok {
				continue
			}
			for _, e := range list {
				if n, ok := CleanName(e.Name); ok && e.Score >= 0 {
					e.Name, e.Difficulty = n, d
					s.tables[d] = append(s.tables[d], e)
				}
			}
			s.sortTrim(d)
		}
	}
	if s.secret, err = loadSecret(filepath.Join(opt.Dir, "round.key")); err != nil {
		return nil, err
	}
	return s, nil
}

func loadSecret(p string) ([]byte, error) {
	b, err := os.ReadFile(p)
	if err == nil && len(b) >= 32 {
		return b[:32], nil
	}
	b = make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return nil, err
	}
	if err := writeAtomic(p, b, 0o600); err != nil {
		return nil, err
	}
	return b, nil
}

func (s *Store) path() string { return filepath.Join(s.opt.Dir, "scores.json") }

func (s *Store) sortTrim(d string) {
	t := s.tables[d]
	sort.SliceStable(t, func(i, j int) bool {
		if t[i].Score != t[j].Score {
			return t[i].Score > t[j].Score
		}
		return t[i].Date.Before(t[j].Date) // earlier wins a tie
	})
	if len(t) > s.opt.PerTable {
		t = t[:s.opt.PerTable]
	}
	s.tables[d] = t
}

// Table returns a copy of the table of difficulty d.
func (s *Store) Table(d string) ([]Entry, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	t, ok := s.tables[d]
	return append([]Entry(nil), t...), ok
}

// All returns every entry of every table, best first.
func (s *Store) All() []Entry {
	s.mu.Lock()
	var out []Entry
	for _, d := range s.opt.Difficulties {
		out = append(out, s.tables[d]...)
	}
	s.mu.Unlock()
	sort.SliceStable(out, func(i, j int) bool { return out[i].Score > out[j].Score })
	return out
}

// Tables returns a copy of all tables.
func (s *Store) Tables() map[string][]Entry {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make(map[string][]Entry, len(s.tables))
	for d, t := range s.tables {
		out[d] = append([]Entry(nil), t...)
	}
	return out
}

// Qualifies reports whether score would enter the table of d.
func (s *Store) Qualifies(d string, score int64) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	t, ok := s.tables[d]
	if !ok || score <= 0 {
		return false
	}
	return len(t) < s.opt.PerTable || score > t[len(t)-1].Score
}

// --- round tokens -----------------------------------------------------------

const tokenLen = 16 + 8 + 1 + 16

// NewRound returns a token for a round on difficulty d started now.
func (s *Store) NewRound(d string) (string, error) {
	idx := s.diffIndex(d)
	if idx < 0 {
		return "", ErrDifficulty
	}
	b := make([]byte, tokenLen)
	if _, err := rand.Read(b[:16]); err != nil {
		return "", err
	}
	binary.BigEndian.PutUint64(b[16:24], uint64(s.opt.Now().UnixMilli()))
	b[24] = byte(idx)
	copy(b[25:], s.mac(b[:25]))
	return base64.RawURLEncoding.EncodeToString(b), nil
}

func (s *Store) mac(b []byte) []byte {
	m := hmac.New(sha256.New, s.secret)
	m.Write(b)
	return m.Sum(nil)[:16]
}

func (s *Store) diffIndex(d string) int {
	for i, x := range s.opt.Difficulties {
		if x == d {
			return i
		}
	}
	return -1
}

// checkToken validates tok for difficulty d and returns the round length.
// It must be called with s.mu held. A valid token is consumed.
func (s *Store) checkToken(tok, d string) (time.Duration, error) {
	b, err := base64.RawURLEncoding.DecodeString(tok)
	if err != nil || len(b) != tokenLen {
		return 0, ErrToken
	}
	if !hmac.Equal(b[25:], s.mac(b[:25])) || int(b[24]) != s.diffIndex(d) {
		return 0, ErrToken
	}
	now := s.opt.Now()
	start := time.UnixMilli(int64(binary.BigEndian.Uint64(b[16:24])))
	age := now.Sub(start)
	if age < 0 || age > s.opt.MaxRound {
		return 0, ErrToken
	}
	for n, exp := range s.used {
		if now.After(exp) {
			delete(s.used, n)
		}
	}
	nonce := string(b[:16])
	if _, dup := s.used[nonce]; dup {
		return 0, ErrToken
	}
	s.used[nonce] = start.Add(s.opt.MaxRound)
	return age, nil
}

// --- submissions ------------------------------------------------------------

// Result is the outcome of Submit.
type Result struct {
	// Rank is the 1-based place in the table, or 0 when the score did not
	// make it into the table.
	Rank  int     `json:"rank"`
	Table []Entry `json:"scores"`
}

// Submit validates a finished round and records it when it is good enough.
func (s *Store) Submit(sub Submission) (Result, error) {
	name, ok := CleanName(sub.Name)
	if !ok {
		return Result{}, ErrName
	}
	if s.diffIndex(sub.Difficulty) < 0 {
		return Result{}, ErrDifficulty
	}
	if sub.Score < 0 || sub.Level < 1 || sub.Level > MaxLevel || sub.Length < 0 || sub.Length > 5000 || sub.Fruits < 0 || sub.Fruits > 100000 {
		return Result{}, ErrImplausible
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	age, err := s.checkToken(sub.Token, sub.Difficulty)
	if err != nil {
		return Result{}, err
	}
	if sub.Score > 0 && age < s.opt.MinRound {
		return Result{}, ErrImplausible
	}
	if float64(sub.Score) > s.opt.PointsPerSecond*age.Seconds()+5000 {
		return Result{}, ErrImplausible
	}
	e := Entry{
		Name: name, Score: sub.Score, Level: sub.Level, Difficulty: sub.Difficulty,
		Length: sub.Length, Fruits: sub.Fruits, Completed: sub.Completed,
		Seconds: int(age.Seconds()), Date: s.opt.Now().UTC().Truncate(time.Second),
	}
	res := Result{}
	if sub.Score > 0 {
		d := sub.Difficulty
		s.tables[d] = append(s.tables[d], e)
		s.sortTrim(d)
		for i, x := range s.tables[d] {
			if x == e {
				res.Rank = i + 1
				break
			}
		}
		if res.Rank > 0 {
			if err := s.saveLocked(); err != nil {
				return Result{}, err
			}
		}
	}
	res.Table = append([]Entry{}, s.tables[sub.Difficulty]...)
	return res, nil
}

// Reset empties the table of d, or all tables when d is "".
func (s *Store) Reset(d string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	for k := range s.tables {
		if d == "" || k == d {
			s.tables[k] = []Entry{}
		}
	}
	return s.saveLocked()
}

func (s *Store) saveLocked() error {
	b, err := json.MarshalIndent(file{Version: 1, Tables: s.tables}, "", "  ")
	if err != nil {
		return err
	}
	return writeAtomic(s.path(), append(b, '\n'), 0o600)
}

func writeAtomic(p string, b []byte, mode os.FileMode) error {
	f, err := os.CreateTemp(filepath.Dir(p), "."+filepath.Base(p)+".*")
	if err != nil {
		return err
	}
	tmp := f.Name()
	defer os.Remove(tmp)
	if err := f.Chmod(mode); err != nil {
		f.Close()
		return err
	}
	if _, err := f.Write(b); err != nil {
		f.Close()
		return err
	}
	if err := f.Sync(); err != nil {
		f.Close()
		return err
	}
	if err := f.Close(); err != nil {
		return err
	}
	return os.Rename(tmp, p)
}

// CleanName normalises a player name: trims and collapses spaces and
// accepts 1-16 letters, digits, spaces and - _ .
func CleanName(n string) (string, bool) {
	n = strings.Join(strings.Fields(n), " ")
	if n == "" || !utf8.ValidString(n) || utf8.RuneCountInString(n) > 16 {
		return "", false
	}
	for _, r := range n {
		if !(unicode.IsLetter(r) || unicode.IsDigit(r) || r == ' ' || r == '-' || r == '_' || r == '.') {
			return "", false
		}
	}
	return n, true
}
