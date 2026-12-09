//go:build linux

package harden

import (
	"encoding/binary"
	"errors"
	"fmt"
	"os"
	"unsafe"

	"golang.org/x/sys/unix"
)

// Landlock UAPI constants (include/uapi/linux/landlock.h).
const (
	llCreateRulesetVersion = 1 << 0

	llRulePathBeneath = 1
	llRuleNetPort     = 2

	llExecute    = 1 << 0
	llWriteFile  = 1 << 1
	llReadFile   = 1 << 2
	llReadDir    = 1 << 3
	llRemoveDir  = 1 << 4
	llRemoveFile = 1 << 5
	llMakeChar   = 1 << 6
	llMakeDir    = 1 << 7
	llMakeReg    = 1 << 8
	llMakeSock   = 1 << 9
	llMakeFifo   = 1 << 10
	llMakeBlock  = 1 << 11
	llMakeSym    = 1 << 12
	llRefer      = 1 << 13 // ABI 2
	llTruncate   = 1 << 14 // ABI 3
	llIoctlDev   = 1 << 15 // ABI 5

	llNetBindTCP    = 1 << 0 // ABI 4
	llNetConnectTCP = 1 << 1 // ABI 4

	llScopeAbstractUnix = 1 << 0 // ABI 6
	llScopeSignal       = 1 << 1 // ABI 6
)

// LandlockABI returns the Landlock ABI version of the kernel (0 = none).
func LandlockABI() int {
	v, _, e := unix.Syscall(unix.SYS_LANDLOCK_CREATE_RULESET, 0, 0, llCreateRulesetVersion)
	if e != 0 {
		return 0
	}
	return int(v)
}

func fsRights(abi int) uint64 {
	m := uint64(llExecute | llWriteFile | llReadFile | llReadDir | llRemoveDir | llRemoveFile |
		llMakeChar | llMakeDir | llMakeReg | llMakeSock | llMakeFifo | llMakeBlock | llMakeSym)
	if abi >= 2 {
		m |= llRefer
	}
	if abi >= 3 {
		m |= llTruncate
	}
	if abi >= 5 {
		m |= llIoctlDev
	}
	return m
}

func landlock(p Policy) (int, error) {
	abi := LandlockABI()
	if abi <= 0 {
		return 0, errors.New("not supported by this kernel (or disabled)")
	}
	handled := fsRights(abi)
	// struct landlock_ruleset_attr { u64 handled_access_fs; u64 handled_access_net; u64 scoped; }
	attr := make([]byte, 24)
	size := 8
	binary.NativeEndian.PutUint64(attr[0:], handled)
	if abi >= 4 {
		binary.NativeEndian.PutUint64(attr[8:], llNetBindTCP|llNetConnectTCP)
		size = 16
	}
	if abi >= 6 {
		binary.NativeEndian.PutUint64(attr[16:], llScopeAbstractUnix|llScopeSignal)
		size = 24
	}
	fd, _, e := unix.Syscall(unix.SYS_LANDLOCK_CREATE_RULESET, uintptr(unsafe.Pointer(&attr[0])), uintptr(size), 0)
	if e != 0 {
		return 0, fmt.Errorf("create ruleset: %w", e)
	}
	defer unix.Close(int(fd))

	rw := uint64(llReadFile|llWriteFile|llReadDir|llRemoveDir|llRemoveFile|llMakeDir|llMakeReg) & handled
	if abi >= 2 {
		rw |= llRefer
	}
	if abi >= 3 {
		rw |= llTruncate
	}
	for _, d := range p.ReadWrite {
		if err := addPath(int(fd), d, rw); err != nil {
			return 0, err
		}
	}
	for _, f := range p.ReadOnly {
		if err := addPath(int(fd), f, llReadFile|llReadDir); err != nil {
			return 0, err
		}
	}
	if abi >= 4 {
		for _, port := range p.BindPorts {
			// struct landlock_net_port_attr { u64 allowed_access; u64 port; }
			na := make([]byte, 16)
			binary.NativeEndian.PutUint64(na[0:], llNetBindTCP)
			binary.NativeEndian.PutUint64(na[8:], uint64(port))
			if _, _, e := unix.Syscall6(unix.SYS_LANDLOCK_ADD_RULE, fd, llRuleNetPort, uintptr(unsafe.Pointer(&na[0])), 0, 0, 0); e != 0 {
				return 0, fmt.Errorf("net rule %d: %w", port, e)
			}
		}
	}
	if _, err := allThreads(unix.SYS_LANDLOCK_RESTRICT_SELF, fd, 0, 0, 0, 0, 0); err != nil && err != errSingleThread {
		return 0, fmt.Errorf("restrict self: %w", err)
	}
	return abi, nil
}

// addPath allows access below path (a directory) or to path (a file).
// Paths that do not exist are ignored.
func addPath(rulesetFD int, path string, access uint64) error {
	f, err := os.OpenFile(path, unix.O_PATH|unix.O_CLOEXEC, 0)
	if err != nil {
		if os.IsNotExist(err) {
			return nil
		}
		return err
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		return err
	}
	if !st.IsDir() {
		access &= llExecute | llWriteFile | llReadFile | llTruncate | llIoctlDev
	}
	// struct landlock_path_beneath_attr { u64 allowed_access; s32 parent_fd; } __attribute__((packed))
	b := make([]byte, 12)
	binary.NativeEndian.PutUint64(b[0:], access)
	binary.NativeEndian.PutUint32(b[8:], uint32(f.Fd()))
	if _, _, e := unix.Syscall6(unix.SYS_LANDLOCK_ADD_RULE, uintptr(rulesetFD), llRulePathBeneath, uintptr(unsafe.Pointer(&b[0])), 0, 0, 0); e != 0 {
		return fmt.Errorf("rule for %s: %w", path, e)
	}
	return nil
}
