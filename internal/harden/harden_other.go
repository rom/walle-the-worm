//go:build !linux

package harden

import "errors"

// Apply is a no-op outside Linux (the server still runs, unconfined).
func Apply(p Policy) (*Report, error) {
	r := &Report{}
	r.skip("all (not Linux)")
	if p.Strict {
		return r, errors.New("hardening is only supported on Linux")
	}
	return r, nil
}
