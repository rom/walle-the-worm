//go:build linux && (amd64 || arm64)

package harden

import (
	"fmt"
	"unsafe"

	"golang.org/x/sys/unix"
)

// deniedCommon are system calls a web server never needs once it runs.
// They fail with EPERM; the process is not killed, so a library that
// probes for a feature just sees it as unavailable.
var deniedCommon = []uintptr{
	// running programs: the server never executes anything
	unix.SYS_EXECVE, unix.SYS_EXECVEAT,
	// other processes' memory, debugging
	unix.SYS_PTRACE, unix.SYS_PROCESS_VM_READV, unix.SYS_PROCESS_VM_WRITEV,
	unix.SYS_KCMP, unix.SYS_PIDFD_GETFD, unix.SYS_PIDFD_OPEN, unix.SYS_PROCESS_MADVISE,
	// kernel modules, kexec, reboot
	unix.SYS_INIT_MODULE, unix.SYS_FINIT_MODULE, unix.SYS_DELETE_MODULE,
	unix.SYS_KEXEC_LOAD, unix.SYS_KEXEC_FILE_LOAD, unix.SYS_REBOOT,
	// mounts and namespaces
	unix.SYS_MOUNT, unix.SYS_UMOUNT2, unix.SYS_PIVOT_ROOT, unix.SYS_CHROOT,
	unix.SYS_UNSHARE, unix.SYS_SETNS, unix.SYS_OPEN_TREE, unix.SYS_MOVE_MOUNT,
	unix.SYS_FSOPEN, unix.SYS_FSCONFIG, unix.SYS_FSMOUNT, unix.SYS_FSPICK, unix.SYS_MOUNT_SETATTR,
	// rarely needed kernel attack surface
	unix.SYS_BPF, unix.SYS_PERF_EVENT_OPEN, unix.SYS_USERFAULTFD,
	unix.SYS_KEYCTL, unix.SYS_ADD_KEY, unix.SYS_REQUEST_KEY,
	unix.SYS_IO_URING_SETUP, unix.SYS_IO_URING_ENTER, unix.SYS_IO_URING_REGISTER,
	unix.SYS_OPEN_BY_HANDLE_AT, unix.SYS_NAME_TO_HANDLE_AT,
	unix.SYS_FANOTIFY_INIT, unix.SYS_INOTIFY_INIT1, unix.SYS_QUOTACTL, unix.SYS_ACCT,
	unix.SYS_SWAPON, unix.SYS_SWAPOFF, unix.SYS_SYSLOG, unix.SYS_VHANGUP,
	unix.SYS_LOOKUP_DCOOKIE, unix.SYS_MOVE_PAGES, unix.SYS_MBIND,
	unix.SYS_SET_MEMPOLICY, unix.SYS_MIGRATE_PAGES, unix.SYS_MEMFD_CREATE,
	unix.SYS_REMAP_FILE_PAGES,
	// clock and host identity
	unix.SYS_SETTIMEOFDAY, unix.SYS_CLOCK_SETTIME, unix.SYS_CLOCK_ADJTIME, unix.SYS_ADJTIMEX,
	unix.SYS_SETHOSTNAME, unix.SYS_SETDOMAINNAME,
	// identity changes (privileges were dropped before)
	unix.SYS_SETUID, unix.SYS_SETGID, unix.SYS_SETREUID, unix.SYS_SETREGID,
	unix.SYS_SETRESUID, unix.SYS_SETRESGID, unix.SYS_SETFSUID, unix.SYS_SETFSGID,
	unix.SYS_SETGROUPS, unix.SYS_CAPSET, unix.SYS_PERSONALITY,
	// no further changes to the sandbox itself
	unix.SYS_LANDLOCK_CREATE_RULESET, unix.SYS_LANDLOCK_ADD_RULE, unix.SYS_LANDLOCK_RESTRICT_SELF,
	// file ownership and special files
	unix.SYS_FCHOWN, unix.SYS_FCHOWNAT, unix.SYS_MKNODAT,
}

// DeniedSyscalls returns the system call numbers the filter rejects.
func DeniedSyscalls() []uintptr { return append(append([]uintptr{}, deniedCommon...), deniedArch...) }

// Classic BPF opcodes.
const (
	bpfLdWAbs = 0x20 // BPF_LD | BPF_W | BPF_ABS
	bpfJeqK   = 0x15 // BPF_JMP | BPF_JEQ | BPF_K
	bpfRetK   = 0x06 // BPF_RET | BPF_K

	offNr   = 0  // offsetof(struct seccomp_data, nr)
	offArch = 4  // offsetof(struct seccomp_data, arch)
	offArg0 = 16 // offsetof(struct seccomp_data, args[0]), low word on little endian
)

func stmt(code uint16, k uint32) unix.SockFilter { return unix.SockFilter{Code: code, K: k} }
func jeq(k uint32, jt, jf uint8) unix.SockFilter {
	return unix.SockFilter{Code: bpfJeqK, Jt: jt, Jf: jf, K: k}
}

func buildFilter() []unix.SockFilter {
	allow := uint32(unix.SECCOMP_RET_ALLOW)
	eperm := uint32(unix.SECCOMP_RET_ERRNO) | uint32(unix.EPERM)
	eafnosupport := uint32(unix.SECCOMP_RET_ERRNO) | uint32(unix.EAFNOSUPPORT)
	denied := DeniedSyscalls()

	var f []unix.SockFilter
	// Wrong architecture (e.g. 32-bit entry points): kill.
	f = append(f, stmt(bpfLdWAbs, offArch))
	f = append(f, jeq(auditArch, 1, 0))
	f = append(f, stmt(bpfRetK, unix.SECCOMP_RET_KILL_PROCESS))
	f = append(f, stmt(bpfLdWAbs, offNr))
	// socket(2): only AF_UNIX, AF_INET and AF_INET6 (no netlink, packet, ...).
	f = append(f, jeq(unix.SYS_SOCKET, 0, 6))
	f = append(f, stmt(bpfLdWAbs, offArg0))
	f = append(f, jeq(unix.AF_INET, 2, 0))
	f = append(f, jeq(unix.AF_INET6, 1, 0))
	f = append(f, jeq(unix.AF_UNIX, 0, 1))
	f = append(f, stmt(bpfRetK, allow))
	f = append(f, stmt(bpfRetK, eafnosupport))
	// After the socket block the accumulator still holds the call number
	// when the first jump was not taken.
	n := len(denied)
	for i, nr := range denied {
		// jump to the EPERM return at the end when equal
		f = append(f, jeq(uint32(nr), uint8(n-i), 0))
	}
	f = append(f, stmt(bpfRetK, allow))
	f = append(f, stmt(bpfRetK, eperm))
	return f
}

func seccomp() (int, error) {
	f := buildFilter()
	prog := unix.SockFprog{Len: uint16(len(f)), Filter: &f[0]}
	r, _, e := unix.Syscall(unix.SYS_SECCOMP, unix.SECCOMP_SET_MODE_FILTER, unix.SECCOMP_FILTER_FLAG_TSYNC, uintptr(unsafe.Pointer(&prog)))
	if e != 0 {
		return 0, e
	}
	if r != 0 {
		return 0, fmt.Errorf("thread %d could not be synchronised", r)
	}
	return len(DeniedSyscalls()), nil
}
