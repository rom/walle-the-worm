//go:build linux && !amd64 && !arm64

package harden

import "errors"

func seccomp() (int, error) { return 0, errors.New("no filter for this architecture") }
