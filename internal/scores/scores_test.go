package scores

import (
	"errors"
	"testing"
	"time"
)

type clock struct{ t time.Time }

func (c *clock) now() time.Time { return c.t }

func open(t *testing.T, c *clock, dir string) *Store {
	t.Helper()
	s, err := Open(Options{Dir: dir, PerTable: 3, Difficulties: []string{"easy", "normal"},
		MinRound: 2 * time.Second, MaxRound: time.Hour, PointsPerSecond: 100, Now: c.now})
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func play(t *testing.T, s *Store, c *clock, d, name string, score int64, dur time.Duration) (Result, error) {
	t.Helper()
	tok, err := s.NewRound(d)
	if err != nil {
		t.Fatal(err)
	}
	c.t = c.t.Add(dur)
	return s.Submit(Submission{Name: name, Score: score, Level: 3, Difficulty: d, Token: tok})
}

func TestTopNAndPersistence(t *testing.T) {
	dir := t.TempDir()
	c := &clock{t: time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)}
	s := open(t, c, dir)
	for i, sc := range []int64{500, 900, 100, 700} {
		r, err := play(t, s, c, "normal", "P"+string(rune('a'+i)), sc, time.Minute)
		if err != nil {
			t.Fatal(err)
		}
		_ = r
	}
	tab, _ := s.Table("normal")
	if len(tab) != 3 || tab[0].Score != 900 || tab[2].Score != 500 {
		t.Fatalf("table %+v", tab)
	}
	r, err := play(t, s, c, "normal", "Low", 50, time.Minute)
	if err != nil || r.Rank != 0 {
		t.Fatalf("low score ranked: %+v %v", r, err)
	}
	r, err = play(t, s, c, "normal", "Top", 1000, time.Minute)
	if err != nil || r.Rank != 1 {
		t.Fatalf("top score: %+v %v", r, err)
	}
	s2 := open(t, c, dir)
	tab, _ = s2.Table("normal")
	if len(tab) != 3 || tab[0].Name != "Top" {
		t.Fatalf("not persisted: %+v", tab)
	}
	if all := s2.All(); len(all) != 3 {
		t.Fatalf("all: %d", len(all))
	}
}

func TestTokenRules(t *testing.T) {
	c := &clock{t: time.Unix(1_800_000_000, 0)}
	s := open(t, c, t.TempDir())
	tok, _ := s.NewRound("normal")
	c.t = c.t.Add(time.Minute)
	sub := Submission{Name: "Ada", Score: 10, Level: 1, Difficulty: "normal", Token: tok}
	if _, err := s.Submit(sub); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Submit(sub); !errors.Is(err, ErrToken) {
		t.Fatalf("reused token: %v", err)
	}
	tok, _ = s.NewRound("normal")
	if _, err := s.Submit(Submission{Name: "Ada", Score: 10, Level: 1, Difficulty: "easy", Token: tok}); !errors.Is(err, ErrToken) {
		t.Fatalf("token for another difficulty: %v", err)
	}
	bad := []byte(tok)
	bad[3] ^= 1
	if _, err := s.Submit(Submission{Name: "Ada", Score: 10, Level: 1, Difficulty: "normal", Token: string(bad)}); !errors.Is(err, ErrToken) {
		t.Fatalf("forged token: %v", err)
	}
	tok, _ = s.NewRound("normal")
	c.t = c.t.Add(2 * time.Hour)
	if _, err := s.Submit(Submission{Name: "Ada", Score: 10, Level: 1, Difficulty: "normal", Token: tok}); !errors.Is(err, ErrToken) {
		t.Fatalf("expired token: %v", err)
	}
}

func TestPlausibility(t *testing.T) {
	c := &clock{t: time.Unix(1_800_000_000, 0)}
	s := open(t, c, t.TempDir())
	if _, err := play(t, s, c, "normal", "Fast", 50, time.Second); !errors.Is(err, ErrImplausible) {
		t.Fatalf("too short round: %v", err)
	}
	if _, err := play(t, s, c, "normal", "Cheat", 1_000_000, 10*time.Second); !errors.Is(err, ErrImplausible) {
		t.Fatalf("too many points: %v", err)
	}
	if _, err := play(t, s, c, "normal", "Ok", 5000, 60*time.Second); err != nil {
		t.Fatalf("plausible score: %v", err)
	}
}

func TestNames(t *testing.T) {
	for in, want := range map[string]string{"  Ada   Lovelace ": "Ada Lovelace", "Zoë_1": "Zoë_1", "a.b-c": "a.b-c"} {
		if got, ok := CleanName(in); !ok || got != want {
			t.Errorf("%q -> %q %v", in, got, ok)
		}
	}
	for _, in := range []string{"", "   ", "<script>", "seventeen chars!!", "a‮b"} {
		if _, ok := CleanName(in); ok {
			t.Errorf("%q accepted", in)
		}
	}
}
