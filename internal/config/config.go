// Package config loads the server configuration.
//
// Values are taken, in increasing order of precedence, from
//
//  1. the built-in defaults (Defaults),
//  2. a JSON configuration file (-config FILE or WALLE_CONFIG),
//  3. environment variables (WALLE_PORT, WALLE_DATA_DIR, ...),
//  4. command line flags (-port, -data-dir, ...).
//
// Every option has exactly one name, used as flag name and (upper case,
// dashes turned into underscores, prefixed with WALLE_) as environment
// variable name. The JSON file uses the nested structure of Config.
package config

import (
	"bytes"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"net"
	"net/netip"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"
)

// Duration is a time.Duration that reads and writes "1m30s" in JSON.
type Duration struct{ time.Duration }

func (d Duration) MarshalJSON() ([]byte, error) { return json.Marshal(d.String()) }

func (d *Duration) UnmarshalJSON(b []byte) error {
	var s string
	if err := json.Unmarshal(b, &s); err != nil {
		var n float64
		if err2 := json.Unmarshal(b, &n); err2 != nil {
			return fmt.Errorf("duration must be a string like \"30s\": %w", err)
		}
		d.Duration = time.Duration(n * float64(time.Second))
		return nil
	}
	v, err := time.ParseDuration(s)
	if err != nil {
		return err
	}
	d.Duration = v
	return nil
}

// TLS configures HTTPS.
type TLS struct {
	// CertFile and KeyFile enable HTTPS on Port when both are set. The
	// files are re-read on SIGHUP and when their modification time changes.
	CertFile string `json:"certFile"`
	KeyFile  string `json:"keyFile"`
	// RedirectPort, when not 0, opens a plain HTTP listener that redirects
	// to HTTPS and serves ACME http-01 challenges from ACMEWebroot.
	RedirectPort int    `json:"redirectPort"`
	ACMEWebroot  string `json:"acmeWebroot"`
	// PublicPort is the HTTPS port clients connect to, when it differs
	// from Port (port forwarding, e.g. 443 -> 8443). Redirects use it.
	PublicPort int `json:"publicPort"`
	// HSTS sets Strict-Transport-Security on HTTPS responses.
	HSTS bool `json:"hsts"`
	// ReloadInterval is how often the certificate files are checked for
	// changes (0 disables polling; SIGHUP always works).
	ReloadInterval Duration `json:"reloadInterval"`
}

// Hardening configures the process sandbox (see docs/SECURITY.md).
type Hardening struct {
	// User and Group: when started as root, switch to them after the
	// listeners are open and the files are read.
	User  string `json:"user"`
	Group string `json:"group"`
	// NoNewPrivs sets PR_SET_NO_NEW_PRIVS.
	NoNewPrivs bool `json:"noNewPrivs"`
	// DropCapabilities clears every capability (effective, permitted,
	// inheritable, ambient and the bounding set).
	DropCapabilities bool `json:"dropCapabilities"`
	// Landlock restricts file system access to the data directory
	// (read-write) and the certificate files (read-only), and TCP to
	// binding the configured ports (no outgoing connections).
	Landlock bool `json:"landlock"`
	// Seccomp installs a system call filter that denies calls a web server
	// never needs (exec, ptrace, mount, module loading, bpf, ...).
	Seccomp bool `json:"seccomp"`
	// Strict makes the server refuse to start when a layer cannot be
	// applied (instead of logging a warning and going on).
	Strict bool `json:"strict"`
	// MaxFileSize bounds the size of files the process may write
	// (RLIMIT_FSIZE), in bytes. 0 leaves it unchanged.
	MaxFileSize int64 `json:"maxFileSize"`
}

// Scores configures the top-10 tables.
type Scores struct {
	// PerTable is the number of entries kept per difficulty (top N).
	PerTable int `json:"perTable"`
	// MinRound is the shortest time between starting a round and
	// submitting its score that is accepted.
	MinRound Duration `json:"minRound"`
	// MaxRound is how long a round token stays valid.
	MaxRound Duration `json:"maxRound"`
	// PointsPerSecond bounds how fast a score may grow (plausibility check).
	PointsPerSecond float64 `json:"pointsPerSecond"`
}

// RateLimit limits API writes per client address.
type RateLimit struct {
	PerMinute float64 `json:"perMinute"`
	Burst     int     `json:"burst"`
}

// Game holds defaults offered to the browser client.
type Game struct {
	Title             string `json:"title"`
	DefaultDifficulty string `json:"defaultDifficulty"`
	// UnlockAll makes every level selectable from the start.
	UnlockAll bool `json:"unlockAll"`
	// DefaultTheme is the theme new players start with ("auto" follows
	// the world of each level).
	DefaultTheme string `json:"defaultTheme"`
	// Music and Sounds are the initial on/off switches for new players.
	Music  bool `json:"music"`
	Sounds bool `json:"sounds"`
}

// Config is the complete server configuration.
type Config struct {
	// Listen is the address to bind ("" or "0.0.0.0" = all IPv4, "::" =
	// all, "127.0.0.1" = loopback only).
	Listen string `json:"listen"`
	// Port is the TCP port of the game (HTTP, or HTTPS when TLS is set).
	Port int `json:"port"`
	// DataDir holds scores.json and the round secret.
	DataDir string `json:"dataDir"`
	// StaticDir serves the web client from disk instead of the embedded
	// copy (development).
	StaticDir string `json:"staticDir"`
	// LogLevel is debug, info, warn or error; LogFormat text or json.
	LogLevel  string `json:"logLevel"`
	LogFormat string `json:"logFormat"`
	// AccessLog logs every request.
	AccessLog bool `json:"accessLog"`
	// TrustedProxies lists networks (CIDR) whose X-Forwarded-For and
	// X-Forwarded-Proto headers are believed, e.g. the arcade launcher on
	// 127.0.0.1/32 or a reverse proxy.
	TrustedProxies []string `json:"trustedProxies"`
	// FrameAncestors are origins allowed to embed the game in a frame
	// (CSP frame-ancestors). 'self' is always allowed.
	FrameAncestors []string `json:"frameAncestors"`
	// Timeouts of the HTTP server.
	ReadTimeout     Duration `json:"readTimeout"`
	WriteTimeout    Duration `json:"writeTimeout"`
	IdleTimeout     Duration `json:"idleTimeout"`
	ShutdownTimeout Duration `json:"shutdownTimeout"`
	MaxHeaderBytes  int      `json:"maxHeaderBytes"`

	TLS       TLS       `json:"tls"`
	Hardening Hardening `json:"hardening"`
	Scores    Scores    `json:"scores"`
	RateLimit RateLimit `json:"rateLimit"`
	Game      Game      `json:"game"`

	trusted []netip.Prefix
}

// Difficulties are the difficulty identifiers, from easiest to hardest.
var Difficulties = []string{"super-easy", "easy", "normal", "hard", "super-hard", "insane"}

// ValidDifficulty reports whether d is one of Difficulties.
func ValidDifficulty(d string) bool {
	for _, x := range Difficulties {
		if x == d {
			return true
		}
	}
	return false
}

// Themes are the theme identifiers the client knows.
var Themes = []string{"auto", "meadow", "desert", "glacier", "abyss", "volcano", "neon", "lcd", "candy", "contrast"}

// Defaults returns the built-in configuration.
func Defaults() *Config {
	return &Config{
		Listen:          "",
		Port:            8080,
		DataDir:         "data",
		LogLevel:        "info",
		LogFormat:       "text",
		ReadTimeout:     Duration{10 * time.Second},
		WriteTimeout:    Duration{30 * time.Second},
		IdleTimeout:     Duration{120 * time.Second},
		ShutdownTimeout: Duration{10 * time.Second},
		MaxHeaderBytes:  16 << 10,
		TLS: TLS{
			HSTS:           true,
			ReloadInterval: Duration{5 * time.Minute},
		},
		Hardening: Hardening{
			NoNewPrivs:       true,
			DropCapabilities: true,
			Landlock:         true,
			Seccomp:          true,
			MaxFileSize:      64 << 20,
		},
		Scores: Scores{
			PerTable:        10,
			MinRound:        Duration{3 * time.Second},
			MaxRound:        Duration{6 * time.Hour},
			PointsPerSecond: 1500,
		},
		RateLimit: RateLimit{PerMinute: 30, Burst: 10},
		Game: Game{
			Title:             "Walle the Worm",
			DefaultDifficulty: "normal",
			DefaultTheme:      "auto",
			Music:             true,
			Sounds:            true,
		},
	}
}

// option is one configurable value, reachable as flag, env var and JSON.
type option struct {
	name  string
	usage string
	set   func(c *Config, v string) error
	get   func(c *Config) string
	bool  bool
}

func str(p func(c *Config) *string) (func(*Config, string) error, func(*Config) string) {
	return func(c *Config, v string) error { *p(c) = v; return nil },
		func(c *Config) string { return *p(c) }
}

func integer(p func(c *Config) *int) (func(*Config, string) error, func(*Config) string) {
	return func(c *Config, v string) error {
			n, err := strconv.Atoi(strings.TrimSpace(v))
			if err != nil {
				return fmt.Errorf("not an integer: %q", v)
			}
			*p(c) = n
			return nil
		},
		func(c *Config) string { return strconv.Itoa(*p(c)) }
}

func int64v(p func(c *Config) *int64) (func(*Config, string) error, func(*Config) string) {
	return func(c *Config, v string) error {
			n, err := strconv.ParseInt(strings.TrimSpace(v), 10, 64)
			if err != nil {
				return fmt.Errorf("not an integer: %q", v)
			}
			*p(c) = n
			return nil
		},
		func(c *Config) string { return strconv.FormatInt(*p(c), 10) }
}

func float(p func(c *Config) *float64) (func(*Config, string) error, func(*Config) string) {
	return func(c *Config, v string) error {
			n, err := strconv.ParseFloat(strings.TrimSpace(v), 64)
			if err != nil {
				return fmt.Errorf("not a number: %q", v)
			}
			*p(c) = n
			return nil
		},
		func(c *Config) string { return strconv.FormatFloat(*p(c), 'g', -1, 64) }
}

func boolean(p func(c *Config) *bool) (func(*Config, string) error, func(*Config) string) {
	return func(c *Config, v string) error {
			b, err := strconv.ParseBool(strings.TrimSpace(v))
			if err != nil {
				return fmt.Errorf("not a boolean: %q", v)
			}
			*p(c) = b
			return nil
		},
		func(c *Config) string { return strconv.FormatBool(*p(c)) }
}

func duration(p func(c *Config) *Duration) (func(*Config, string) error, func(*Config) string) {
	return func(c *Config, v string) error {
			d, err := time.ParseDuration(strings.TrimSpace(v))
			if err != nil {
				return err
			}
			p(c).Duration = d
			return nil
		},
		func(c *Config) string { return p(c).String() }
}

func list(p func(c *Config) *[]string) (func(*Config, string) error, func(*Config) string) {
	return func(c *Config, v string) error {
			var out []string
			for _, s := range strings.Split(v, ",") {
				if s = strings.TrimSpace(s); s != "" {
					out = append(out, s)
				}
			}
			*p(c) = out
			return nil
		},
		func(c *Config) string { return strings.Join(*p(c), ",") }
}

func opt(name, usage string, f func(*Config, string) error, g func(*Config) string) option {
	return option{name: name, usage: usage, set: f, get: g}
}

func bopt(name, usage string, f func(*Config, string) error, g func(*Config) string) option {
	return option{name: name, usage: usage, set: f, get: g, bool: true}
}

var options = func() []option {
	var o []option
	add := func(x option) { o = append(o, x) }
	s, g := str(func(c *Config) *string { return &c.Listen })
	add(opt("listen", "address to listen on (empty = all interfaces)", s, g))
	s, g = integer(func(c *Config) *int { return &c.Port })
	add(opt("port", "TCP port (HTTP, or HTTPS when a certificate is configured)", s, g))
	s, g = str(func(c *Config) *string { return &c.DataDir })
	add(opt("data-dir", "directory for the high scores", s, g))
	s, g = str(func(c *Config) *string { return &c.StaticDir })
	add(opt("static-dir", "serve the web client from this directory instead of the embedded copy", s, g))
	s, g = str(func(c *Config) *string { return &c.LogLevel })
	add(opt("log-level", "debug, info, warn or error", s, g))
	s, g = str(func(c *Config) *string { return &c.LogFormat })
	add(opt("log-format", "text or json", s, g))
	s, g = boolean(func(c *Config) *bool { return &c.AccessLog })
	add(bopt("access-log", "log every HTTP request", s, g))
	s, g = list(func(c *Config) *[]string { return &c.TrustedProxies })
	add(opt("trusted-proxies", "comma separated CIDRs whose X-Forwarded-* headers are trusted", s, g))
	s, g = list(func(c *Config) *[]string { return &c.FrameAncestors })
	add(opt("frame-ancestors", "comma separated origins allowed to embed the game in a frame", s, g))
	s, g = duration(func(c *Config) *Duration { return &c.ReadTimeout })
	add(opt("read-timeout", "HTTP read timeout", s, g))
	s, g = duration(func(c *Config) *Duration { return &c.WriteTimeout })
	add(opt("write-timeout", "HTTP write timeout", s, g))
	s, g = duration(func(c *Config) *Duration { return &c.IdleTimeout })
	add(opt("idle-timeout", "HTTP keep-alive idle timeout", s, g))
	s, g = duration(func(c *Config) *Duration { return &c.ShutdownTimeout })
	add(opt("shutdown-timeout", "grace period for open requests on shutdown", s, g))
	s, g = integer(func(c *Config) *int { return &c.MaxHeaderBytes })
	add(opt("max-header-bytes", "maximum size of request headers", s, g))

	s, g = str(func(c *Config) *string { return &c.TLS.CertFile })
	add(opt("tls-cert", "PEM certificate (chain) file; enables HTTPS", s, g))
	s, g = str(func(c *Config) *string { return &c.TLS.KeyFile })
	add(opt("tls-key", "PEM private key file", s, g))
	s, g = integer(func(c *Config) *int { return &c.TLS.RedirectPort })
	add(opt("redirect-port", "plain HTTP port that redirects to HTTPS and answers ACME challenges (0 = off)", s, g))
	s, g = integer(func(c *Config) *int { return &c.TLS.PublicPort })
	add(opt("public-port", "HTTPS port clients use, for redirects, when port forwarding maps it to port (0 = port)", s, g))
	s, g = str(func(c *Config) *string { return &c.TLS.ACMEWebroot })
	add(opt("acme-webroot", "directory with .well-known/acme-challenge/ (certbot --webroot)", s, g))
	s, g = boolean(func(c *Config) *bool { return &c.TLS.HSTS })
	add(bopt("hsts", "send Strict-Transport-Security over HTTPS", s, g))
	s, g = duration(func(c *Config) *Duration { return &c.TLS.ReloadInterval })
	add(opt("tls-reload-interval", "how often to check the certificate files for changes (0 = only on SIGHUP)", s, g))

	s, g = str(func(c *Config) *string { return &c.Hardening.User })
	add(opt("user", "when started as root: user to switch to after binding", s, g))
	s, g = str(func(c *Config) *string { return &c.Hardening.Group })
	add(opt("group", "when started as root: group to switch to (default: the user's group)", s, g))
	s, g = boolean(func(c *Config) *bool { return &c.Hardening.NoNewPrivs })
	add(bopt("no-new-privs", "set PR_SET_NO_NEW_PRIVS", s, g))
	s, g = boolean(func(c *Config) *bool { return &c.Hardening.DropCapabilities })
	add(bopt("drop-caps", "drop all Linux capabilities after binding", s, g))
	s, g = boolean(func(c *Config) *bool { return &c.Hardening.Landlock })
	add(bopt("landlock", "confine file system and network access with Landlock", s, g))
	s, g = boolean(func(c *Config) *bool { return &c.Hardening.Seccomp })
	add(bopt("seccomp", "install the seccomp system call filter", s, g))
	s, g = boolean(func(c *Config) *bool { return &c.Hardening.Strict })
	add(bopt("strict-hardening", "refuse to start if a hardening layer is unavailable", s, g))
	s, g = int64v(func(c *Config) *int64 { return &c.Hardening.MaxFileSize })
	add(opt("max-file-size", "RLIMIT_FSIZE in bytes (0 = unchanged)", s, g))

	s, g = integer(func(c *Config) *int { return &c.Scores.PerTable })
	add(opt("scores-per-table", "entries kept per difficulty", s, g))
	s, g = duration(func(c *Config) *Duration { return &c.Scores.MinRound })
	add(opt("min-round", "shortest accepted round", s, g))
	s, g = duration(func(c *Config) *Duration { return &c.Scores.MaxRound })
	add(opt("max-round", "how long a round token stays valid", s, g))
	s, g = float(func(c *Config) *float64 { return &c.Scores.PointsPerSecond })
	add(opt("points-per-second", "plausibility bound for scores", s, g))
	s, g = float(func(c *Config) *float64 { return &c.RateLimit.PerMinute })
	add(opt("rate-limit", "API writes per minute and client address", s, g))
	s, g = integer(func(c *Config) *int { return &c.RateLimit.Burst })
	add(opt("rate-burst", "burst size of the rate limit", s, g))

	s, g = str(func(c *Config) *string { return &c.Game.Title })
	add(opt("title", "title shown in the browser", s, g))
	s, g = str(func(c *Config) *string { return &c.Game.DefaultDifficulty })
	add(opt("default-difficulty", strings.Join(Difficulties, ", "), s, g))
	s, g = str(func(c *Config) *string { return &c.Game.DefaultTheme })
	add(opt("default-theme", strings.Join(Themes, ", "), s, g))
	s, g = boolean(func(c *Config) *bool { return &c.Game.UnlockAll })
	add(bopt("unlock-all", "make every level selectable from the start", s, g))
	s, g = boolean(func(c *Config) *bool { return &c.Game.Music })
	add(bopt("music", "background music on by default", s, g))
	s, g = boolean(func(c *Config) *bool { return &c.Game.Sounds })
	add(bopt("sounds", "sound effects on by default", s, g))
	return o
}()

// EnvName returns the environment variable of an option name.
func EnvName(name string) string {
	return "WALLE_" + strings.ToUpper(strings.ReplaceAll(name, "-", "_"))
}

// rawValue records a flag value so that it can be applied after the
// configuration file was read.
type rawValue struct {
	o   *option
	val string
	set bool
	def string
}

func (r *rawValue) String() string {
	if r == nil {
		return ""
	}
	return r.def
}
func (r *rawValue) Set(v string) error {
	if err := r.o.set(Defaults(), v); err != nil {
		return err
	}
	r.val, r.set = v, true
	return nil
}
func (r *rawValue) IsBoolFlag() bool { return r.o.bool }

// Actions are the non-configuration flags of the command line.
type Actions struct {
	ConfigFile  string
	CheckConfig bool
	PrintConfig bool
	Version     bool
}

// Load parses args (without the program name) and the environment, reads
// the configuration file and returns the validated configuration.
func Load(args []string, getenv func(string) string, stderr io.Writer) (*Config, *Actions, error) {
	fs := flag.NewFlagSet("walle", flag.ContinueOnError)
	fs.SetOutput(stderr)
	act := &Actions{}
	fs.StringVar(&act.ConfigFile, "config", getenv("WALLE_CONFIG"), "JSON configuration file (env WALLE_CONFIG)")
	fs.BoolVar(&act.CheckConfig, "check-config", false, "validate the configuration and exit")
	fs.BoolVar(&act.PrintConfig, "print-config", false, "print the effective configuration as JSON and exit")
	fs.BoolVar(&act.Version, "version", false, "print the version and exit")
	def := Defaults()
	raws := make([]*rawValue, len(options))
	for i := range options {
		o := &options[i]
		raws[i] = &rawValue{o: o, def: o.get(def)}
		fs.Var(raws[i], o.name, o.usage+" (env "+EnvName(o.name)+")")
	}
	fs.Usage = func() {
		fmt.Fprintf(stderr, "Usage: walle [flags]\n\nWalle the Worm game server. Flags override environment variables,\nwhich override the configuration file.\n\n")
		fs.PrintDefaults()
	}
	if err := fs.Parse(args); err != nil {
		return nil, nil, err
	}
	if fs.NArg() > 0 {
		return nil, nil, fmt.Errorf("unexpected argument %q", fs.Arg(0))
	}
	cfg := Defaults()
	if act.ConfigFile != "" {
		if err := cfg.readFile(act.ConfigFile); err != nil {
			return nil, nil, err
		}
	}
	for i := range options {
		o := &options[i]
		if v := getenv(EnvName(o.name)); v != "" {
			if err := o.set(cfg, v); err != nil {
				return nil, nil, fmt.Errorf("%s: %w", EnvName(o.name), err)
			}
		}
	}
	for _, r := range raws {
		if r.set {
			if err := r.o.set(cfg, r.val); err != nil {
				return nil, nil, fmt.Errorf("-%s: %w", r.o.name, err)
			}
		}
	}
	if err := cfg.Validate(); err != nil {
		return nil, nil, err
	}
	return cfg, act, nil
}

func (c *Config) readFile(name string) error {
	b, err := os.ReadFile(name)
	if err != nil {
		return err
	}
	dec := json.NewDecoder(bytes.NewReader(b))
	dec.DisallowUnknownFields()
	if err := dec.Decode(c); err != nil {
		return fmt.Errorf("%s: %w", name, err)
	}
	if dec.More() {
		return fmt.Errorf("%s: trailing data after the JSON object", name)
	}
	// Relative paths in the file are relative to the file itself.
	base := filepath.Dir(name)
	for _, p := range []*string{&c.DataDir, &c.StaticDir, &c.TLS.CertFile, &c.TLS.KeyFile, &c.TLS.ACMEWebroot} {
		if *p != "" && !filepath.IsAbs(*p) {
			*p = filepath.Join(base, *p)
		}
	}
	return nil
}

// Validate checks the configuration and fills derived fields.
func (c *Config) Validate() error {
	var errs []error
	bad := func(f string, a ...any) { errs = append(errs, fmt.Errorf(f, a...)) }
	if c.Listen != "" {
		if _, err := netip.ParseAddr(strings.Trim(c.Listen, "[]")); err != nil && c.Listen != "localhost" {
			bad("listen: %q is not an IP address", c.Listen)
		}
	}
	if c.Port < 1 || c.Port > 65535 {
		bad("port: %d out of range 1-65535", c.Port)
	}
	if c.TLS.RedirectPort < 0 || c.TLS.RedirectPort > 65535 {
		bad("redirectPort: %d out of range", c.TLS.RedirectPort)
	}
	if c.TLS.PublicPort < 0 || c.TLS.PublicPort > 65535 {
		bad("publicPort: %d out of range", c.TLS.PublicPort)
	}
	if c.TLS.RedirectPort != 0 && c.TLS.RedirectPort == c.Port {
		bad("redirectPort must differ from port")
	}
	if (c.TLS.CertFile == "") != (c.TLS.KeyFile == "") {
		bad("tls: certFile and keyFile must be set together")
	}
	if c.TLS.RedirectPort != 0 && c.TLS.CertFile == "" {
		bad("redirectPort needs a TLS certificate")
	}
	if c.DataDir == "" {
		bad("dataDir must not be empty")
	}
	switch c.LogLevel {
	case "debug", "info", "warn", "error":
	default:
		bad("logLevel: %q (want debug, info, warn or error)", c.LogLevel)
	}
	switch c.LogFormat {
	case "text", "json":
	default:
		bad("logFormat: %q (want text or json)", c.LogFormat)
	}
	c.trusted = c.trusted[:0]
	for _, s := range c.TrustedProxies {
		p, err := netip.ParsePrefix(s)
		if err != nil {
			a, err2 := netip.ParseAddr(s)
			if err2 != nil {
				bad("trustedProxies: %q is not a CIDR", s)
				continue
			}
			p = netip.PrefixFrom(a, a.BitLen())
		}
		c.trusted = append(c.trusted, p.Masked())
	}
	for _, o := range c.FrameAncestors {
		if o == "'self'" || o == "*" {
			if o == "*" {
				bad("frameAncestors: \"*\" is not allowed, list the origins")
			}
			continue
		}
		if !(strings.HasPrefix(o, "https://") || strings.HasPrefix(o, "http://")) || strings.ContainsAny(o, " ;,'\"") {
			bad("frameAncestors: %q is not an origin like https://arcade.example.com", o)
		}
	}
	for _, d := range []struct {
		n string
		v time.Duration
	}{{"readTimeout", c.ReadTimeout.Duration}, {"writeTimeout", c.WriteTimeout.Duration}, {"idleTimeout", c.IdleTimeout.Duration}} {
		if d.v <= 0 {
			bad("%s must be positive", d.n)
		}
	}
	if c.MaxHeaderBytes < 1024 {
		bad("maxHeaderBytes must be at least 1024")
	}
	if c.Scores.PerTable < 1 || c.Scores.PerTable > 1000 {
		bad("scores.perTable: %d out of range 1-1000", c.Scores.PerTable)
	}
	if c.Scores.MaxRound.Duration <= c.Scores.MinRound.Duration {
		bad("scores.maxRound must be longer than minRound")
	}
	if c.Scores.PointsPerSecond <= 0 {
		bad("scores.pointsPerSecond must be positive")
	}
	if c.RateLimit.PerMinute <= 0 || c.RateLimit.Burst < 1 {
		bad("rateLimit: perMinute and burst must be positive")
	}
	if !ValidDifficulty(c.Game.DefaultDifficulty) {
		bad("game.defaultDifficulty: %q (want one of %s)", c.Game.DefaultDifficulty, strings.Join(Difficulties, ", "))
	}
	okTheme := false
	for _, t := range Themes {
		okTheme = okTheme || t == c.Game.DefaultTheme
	}
	if !okTheme {
		bad("game.defaultTheme: %q (want one of %s)", c.Game.DefaultTheme, strings.Join(Themes, ", "))
	}
	if c.Game.Title == "" || len(c.Game.Title) > 60 {
		bad("game.title must be 1-60 characters")
	}
	if c.Hardening.Group != "" && c.Hardening.User == "" {
		bad("hardening.group needs hardening.user")
	}
	if c.Hardening.MaxFileSize < 0 {
		bad("hardening.maxFileSize must not be negative")
	}
	return errors.Join(errs...)
}

// TLSEnabled reports whether HTTPS is configured.
func (c *Config) TLSEnabled() bool { return c.TLS.CertFile != "" }

// Trusted reports whether a direct peer address belongs to a trusted proxy.
func (c *Config) Trusted(a netip.Addr) bool {
	a = a.Unmap()
	for _, p := range c.trusted {
		if p.Contains(a) {
			return true
		}
	}
	return false
}

// Addr returns the host:port of the main listener.
func (c *Config) Addr() string { return net.JoinHostPort(c.Listen, strconv.Itoa(c.Port)) }

// RedirectAddr returns the host:port of the HTTP redirect listener.
func (c *Config) RedirectAddr() string {
	return net.JoinHostPort(c.Listen, strconv.Itoa(c.TLS.RedirectPort))
}

// OptionNames lists all option names, sorted (for documentation tests).
func OptionNames() []string {
	var n []string
	for _, o := range options {
		n = append(n, o.name)
	}
	sort.Strings(n)
	return n
}
