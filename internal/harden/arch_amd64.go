//go:build linux && amd64

package harden

import "golang.org/x/sys/unix"

const auditArch = unix.AUDIT_ARCH_X86_64

// deniedArch are amd64-only system calls the server never needs.
var deniedArch = []uintptr{
	unix.SYS_IOPL, unix.SYS_IOPERM, unix.SYS_MODIFY_LDT, unix.SYS_USELIB,
	unix.SYS_USTAT, unix.SYS_SYSFS, unix.SYS_VSERVER, unix.SYS_NFSSERVCTL,
	unix.SYS_AFS_SYSCALL, unix.SYS_TUXCALL, unix.SYS_SECURITY, unix.SYS_CREATE_MODULE,
	unix.SYS_GET_KERNEL_SYMS, unix.SYS_QUERY_MODULE, unix.SYS_GETPMSG, unix.SYS_PUTPMSG,
	unix.SYS__SYSCTL, unix.SYS_FORK, unix.SYS_VFORK,
	unix.SYS_CHOWN, unix.SYS_LCHOWN, unix.SYS_MKNOD,
}
