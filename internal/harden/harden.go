// Package harden confines the running server process on Linux:
//
//   - switch to an unprivileged user and group when started as root,
//   - drop every capability (effective, permitted, inheritable, ambient and
//     the bounding set),
//   - PR_SET_NO_NEW_PRIVS,
//   - resource limits (no core dumps, bounded file size),
//   - Landlock: read-write access only below the data directory, read-only
//     access to the certificate files and the ACME webroot, nothing else;
//     no TCP bind or connect at all (the listeners are opened before),
//     no signals to or abstract sockets of processes outside the sandbox,
//   - a seccomp filter that denies system calls a web server never needs.
//
// Every layer is applied to all threads of the Go runtime. A layer the
// kernel does not support (or that an outer sandbox already forbids, as in
// the arcade launcher) is skipped with a warning, unless Strict is set.
package harden

import "log/slog"

// Policy describes what the process still needs after start-up.
type Policy struct {
	User, Group      string
	NoNewPrivs       bool
	DropCapabilities bool
	Landlock         bool
	Seccomp          bool
	Strict           bool
	MaxFileSize      int64

	// ReadWrite are directories the process may create, change and delete
	// files in; ReadOnly are files or directories it may read.
	ReadWrite []string
	ReadOnly  []string
	// BindPorts are the TCP ports the process may bind.
	BindPorts []int
	// OwnPaths are chowned to User/Group before switching (data dir).
	OwnPaths []string
}

// Report lists what was applied, for the start-up log.
type Report struct {
	Applied []string
	Skipped []string
}

func (r *Report) ok(s string)   { r.Applied = append(r.Applied, s) }
func (r *Report) skip(s string) { r.Skipped = append(r.Skipped, s) }

// Log writes the report.
func (r *Report) Log(l *slog.Logger) {
	l.Info("hardening", "applied", r.Applied)
	if len(r.Skipped) > 0 {
		l.Warn("hardening layers skipped", "skipped", r.Skipped)
	}
}
