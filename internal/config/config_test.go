package config

import (
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func env(m map[string]string) func(string) string { return func(k string) string { return m[k] } }

func TestDefaultsAreValid(t *testing.T) {
	c := Defaults()
	if err := c.Validate(); err != nil {
		t.Fatal(err)
	}
	if c.Port != 8080 {
		t.Fatalf("port %d", c.Port)
	}
}

func TestPrecedence(t *testing.T) {
	dir := t.TempDir()
	f := filepath.Join(dir, "walle.json")
	os.WriteFile(f, []byte(`{"port": 9000, "dataDir": "scores", "game": {"title": "From file", "defaultDifficulty": "hard"}}`), 0o600)

	c, _, err := Load([]string{"-config", f}, env(nil), io.Discard)
	if err != nil {
		t.Fatal(err)
	}
	if c.Port != 9000 || c.Game.Title != "From file" || c.Game.DefaultDifficulty != "hard" {
		t.Fatalf("file not applied: %+v", c)
	}
	if c.DataDir != filepath.Join(dir, "scores") {
		t.Fatalf("relative path not resolved against the file: %s", c.DataDir)
	}

	c, _, err = Load([]string{"-config", f}, env(map[string]string{"WALLE_PORT": "9100"}), io.Discard)
	if err != nil || c.Port != 9100 {
		t.Fatalf("env not applied: %v %d", err, c.Port)
	}

	c, _, err = Load([]string{"-config", f, "-port", "9200", "-landlock=false", "-trusted-proxies", "127.0.0.1/32, ::1"},
		env(map[string]string{"WALLE_PORT": "9100"}), io.Discard)
	if err != nil || c.Port != 9200 || c.Hardening.Landlock {
		t.Fatalf("flags not applied: %v %d %v", err, c.Port, c.Hardening.Landlock)
	}
	if len(c.TrustedProxies) != 2 {
		t.Fatalf("list: %v", c.TrustedProxies)
	}
}

func TestConfigFromEnv(t *testing.T) {
	dir := t.TempDir()
	f := filepath.Join(dir, "c.json")
	os.WriteFile(f, []byte(`{"port": 7000}`), 0o600)
	c, act, err := Load(nil, env(map[string]string{"WALLE_CONFIG": f, "WALLE_MIN_ROUND": "5s"}), io.Discard)
	if err != nil {
		t.Fatal(err)
	}
	if act.ConfigFile != f || c.Port != 7000 || c.Scores.MinRound.Duration != 5*time.Second {
		t.Fatalf("got %+v", c)
	}
}

func TestUnknownFieldsAreRejected(t *testing.T) {
	f := filepath.Join(t.TempDir(), "c.json")
	os.WriteFile(f, []byte(`{"prot": 1}`), 0o600)
	if _, _, err := Load([]string{"-config", f}, env(nil), io.Discard); err == nil || !strings.Contains(err.Error(), "prot") {
		t.Fatalf("want unknown field error, got %v", err)
	}
}

func TestValidation(t *testing.T) {
	for _, args := range [][]string{
		{"-port", "0"},
		{"-port", "70000"},
		{"-tls-cert", "a.pem"},
		{"-redirect-port", "80"},
		{"-default-difficulty", "medium"},
		{"-default-theme", "pink"},
		{"-trusted-proxies", "not-a-net"},
		{"-frame-ancestors", "*"},
		{"-log-level", "loud"},
		{"-listen", "example.com"},
		{"-scores-per-table", "0"},
	} {
		if _, _, err := Load(args, env(nil), io.Discard); err == nil {
			t.Errorf("%v: want an error", args)
		}
	}
}

func TestTrusted(t *testing.T) {
	c, _, err := Load([]string{"-trusted-proxies", "10.0.0.0/8,::1"}, env(nil), io.Discard)
	if err != nil {
		t.Fatal(err)
	}
	for ip, want := range map[string]bool{"10.1.2.3": true, "11.0.0.1": false, "::1": true, "::ffff:10.0.0.9": true} {
		if got := c.Trusted(mustAddr(t, ip)); got != want {
			t.Errorf("%s: got %v", ip, got)
		}
	}
}

func TestEveryOptionHasAnEnvName(t *testing.T) {
	for _, n := range OptionNames() {
		if e := EnvName(n); !strings.HasPrefix(e, "WALLE_") || strings.Contains(e, "-") {
			t.Errorf("%s -> %s", n, e)
		}
	}
}
