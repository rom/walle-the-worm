//go:build linux

package harden

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"os/user"
	"path/filepath"
	"strconv"
	"syscall"
	"time"
	"unsafe"

	"golang.org/x/sys/unix"
)

// allThreads runs a system call on every thread of the process (Go's
// runtime has several). It falls back to the calling thread when the
// runtime cannot do that (cgo builds), which the report mentions.
func allThreads(trap, a1, a2, a3, a4, a5, a6 uintptr) (uintptr, error) {
	r, _, e := syscall.AllThreadsSyscall6(trap, a1, a2, a3, a4, a5, a6)
	if e == syscall.ENOTSUP {
		r, _, e = syscall.Syscall6(trap, a1, a2, a3, a4, a5, a6)
		if e == 0 {
			return r, errSingleThread
		}
	}
	if e != 0 {
		return r, e
	}
	return r, nil
}

var errSingleThread = errors.New("applied to one thread only (cgo build)")

// Apply confines the process according to p.
func Apply(p Policy) (*Report, error) {
	r := &Report{}
	fail := func(layer string, err error) error {
		r.skip(fmt.Sprintf("%s: %v", layer, err))
		if p.Strict {
			return fmt.Errorf("hardening %s: %w", layer, err)
		}
		return nil
	}
	// Load the local time zone now: /etc/localtime is unreachable later.
	_, _ = time.Now().Zone()

	// --- resource limits ---
	if err := unix.Setrlimit(unix.RLIMIT_CORE, &unix.Rlimit{}); err != nil {
		if e := fail("rlimit core", err); e != nil {
			return r, e
		}
	} else {
		r.ok("no core dumps")
	}
	if p.MaxFileSize > 0 {
		lim := &unix.Rlimit{Cur: uint64(p.MaxFileSize), Max: uint64(p.MaxFileSize)}
		var old unix.Rlimit
		if unix.Getrlimit(unix.RLIMIT_FSIZE, &old) == nil && old.Max < lim.Max {
			lim.Cur, lim.Max = old.Max, old.Max
		}
		if err := unix.Setrlimit(unix.RLIMIT_FSIZE, lim); err != nil {
			if e := fail("rlimit fsize", err); e != nil {
				return r, e
			}
		} else {
			r.ok("file size limit")
		}
	}
	_ = unix.Prctl(unix.PR_SET_DUMPABLE, 0, 0, 0, 0)

	// --- identity and capabilities ---
	root := os.Geteuid() == 0
	if root && p.DropCapabilities {
		// While CAP_SETPCAP is still held: lock root out for good and
		// empty the bounding set.
		const secbits = 1<<0 | 1<<1 | 1<<2 | 1<<3 | 1<<6 | 1<<7 // NOROOT(+LOCKED) NO_SETUID_FIXUP(+LOCKED) NO_CAP_AMBIENT_RAISE(+LOCKED)
		if p.User != "" {
			_, _ = allThreads(unix.SYS_PRCTL, unix.PR_SET_SECUREBITS, secbits, 0, 0, 0, 0)
		}
		if err := dropBounding(); err != nil {
			if e := fail("capability bounding set", err); e != nil {
				return r, e
			}
		} else {
			r.ok("bounding set empty")
		}
	}
	if root && p.User != "" {
		if err := switchUser(p); err != nil {
			return r, fmt.Errorf("switching to user %s: %w", p.User, err) // never go on as root by accident
		}
		r.ok("running as " + p.User)
	} else if root {
		r.skip("still root: set hardening.user")
	}
	if p.DropCapabilities {
		if err := dropCaps(); err != nil {
			if e := fail("capabilities", err); e != nil {
				return r, e
			}
		} else {
			r.ok("capabilities dropped")
		}
	}

	// --- no new privileges (required by Landlock and seccomp) ---
	if p.NoNewPrivs || p.Landlock || p.Seccomp {
		if _, err := allThreads(unix.SYS_PRCTL, unix.PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0, 0); err != nil && err != errSingleThread {
			if e := fail("no_new_privs", err); e != nil {
				return r, e
			}
		} else {
			r.ok("no_new_privs")
		}
	}

	if p.Landlock {
		abi, err := landlock(p)
		if err != nil {
			if e := fail("landlock", err); e != nil {
				return r, e
			}
		} else {
			r.ok("landlock ABI " + strconv.Itoa(abi))
		}
	}
	if p.Seccomp {
		n, err := seccomp()
		if err != nil {
			if e := fail("seccomp", err); e != nil {
				return r, e
			}
		} else {
			r.ok(fmt.Sprintf("seccomp (%d calls denied)", n))
		}
	}
	return r, nil
}

func lastCap() int {
	b, err := os.ReadFile("/proc/sys/kernel/cap_last_cap")
	if err == nil {
		if n, err := strconv.Atoi(string(trimNL(b))); err == nil {
			return n
		}
	}
	return 40
}

func trimNL(b []byte) []byte {
	for len(b) > 0 && (b[len(b)-1] == '\n' || b[len(b)-1] == ' ') {
		b = b[:len(b)-1]
	}
	return b
}

func dropBounding() error {
	for c := 0; c <= lastCap(); c++ {
		if _, err := allThreads(unix.SYS_PRCTL, unix.PR_CAPBSET_DROP, uintptr(c), 0, 0, 0, 0); err != nil && err != errSingleThread && err != unix.EINVAL {
			return err
		}
	}
	return nil
}

// dropCaps clears the ambient, inheritable, permitted and effective sets of
// every thread.
func dropCaps() error {
	if _, err := allThreads(unix.SYS_PRCTL, unix.PR_CAP_AMBIENT, unix.PR_CAP_AMBIENT_CLEAR_ALL, 0, 0, 0, 0); err != nil && err != errSingleThread && err != unix.EINVAL {
		return fmt.Errorf("ambient: %w", err)
	}
	hdr := unix.CapUserHeader{Version: unix.LINUX_CAPABILITY_VERSION_3}
	var cur [2]unix.CapUserData
	if err := unix.Capget(&hdr, &cur[0]); err == nil && cur[0].Permitted == 0 && cur[1].Permitted == 0 && cur[0].Inheritable == 0 && cur[1].Inheritable == 0 {
		return nil // nothing held
	}
	var data [2]unix.CapUserData
	if _, err := allThreads(unix.SYS_CAPSET, uintptr(unsafe.Pointer(&hdr)), uintptr(unsafe.Pointer(&data[0])), 0, 0, 0, 0); err != nil && err != errSingleThread {
		return err
	}
	return nil
}

func switchUser(p Policy) error {
	u, err := user.Lookup(p.User)
	if err != nil {
		return err
	}
	uid, err := strconv.Atoi(u.Uid)
	if err != nil {
		return err
	}
	gid, err := strconv.Atoi(u.Gid)
	if err != nil {
		return err
	}
	if p.Group != "" {
		g, err := user.LookupGroup(p.Group)
		if err != nil {
			return err
		}
		if gid, err = strconv.Atoi(g.Gid); err != nil {
			return err
		}
	}
	if uid == 0 {
		return errors.New("refusing to switch to uid 0")
	}
	for _, dir := range p.OwnPaths {
		_ = filepath.WalkDir(dir, func(path string, d fs.DirEntry, err error) error {
			if err == nil && d.Type()&fs.ModeSymlink == 0 {
				_ = os.Lchown(path, uid, gid)
			}
			return nil
		})
	}
	// Go applies these to all threads.
	if err := syscall.Setgroups(nil); err != nil {
		return err
	}
	if err := syscall.Setresgid(gid, gid, gid); err != nil {
		return err
	}
	if err := syscall.Setresuid(uid, uid, uid); err != nil {
		return err
	}
	if os.Geteuid() == 0 || os.Getegid() == 0 && gid != 0 {
		return errors.New("still privileged after setuid")
	}
	return nil
}
