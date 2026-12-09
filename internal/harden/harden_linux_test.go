//go:build linux

package harden

import (
	"errors"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
)

// The sandbox cannot be undone, so it is tested in a child process: the
// test binary runs itself with WALLE_HARDEN_CHILD set.
func TestMain(m *testing.M) {
	if dir := os.Getenv("WALLE_HARDEN_CHILD"); dir != "" {
		os.Exit(child(dir))
	}
	os.Exit(m.Run())
}

func child(dir string) int {
	rep, err := Apply(Policy{NoNewPrivs: true, DropCapabilities: true, Landlock: true, Seccomp: true,
		ReadWrite: []string{dir}, MaxFileSize: 1 << 20})
	if err != nil {
		println("apply:", err.Error())
		return 2
	}
	fail := func(msg string) int { println(msg); return 1 }
	landlock := false
	for _, a := range rep.Applied {
		landlock = landlock || strings.HasPrefix(a, "landlock")
	}
	// writing in the data directory works
	if err := os.WriteFile(filepath.Join(dir, "ok.txt"), []byte("x"), 0o600); err != nil {
		return fail("write in data dir: " + err.Error())
	}
	if err := os.Rename(filepath.Join(dir, "ok.txt"), filepath.Join(dir, "ok2.txt")); err != nil {
		return fail("rename in data dir: " + err.Error())
	}
	if landlock {
		if _, err := os.ReadFile("/etc/passwd"); !errors.Is(err, os.ErrPermission) {
			return fail("read /etc/passwd should be denied, got " + errString(err))
		}
		if l, err := net.Listen("tcp", "127.0.0.1:0"); err == nil {
			l.Close()
			if LandlockABI() >= 4 {
				return fail("bind should be denied")
			}
		}
	}
	// exec is denied by seccomp
	if err := syscall.Exec("/bin/true", []string{"true"}, nil); !errors.Is(err, syscall.EPERM) && !errors.Is(err, syscall.EACCES) {
		return fail("exec should be denied, got " + errString(err))
	}
	// netlink sockets are refused
	if fd, err := syscall.Socket(syscall.AF_NETLINK, syscall.SOCK_RAW, 0); err == nil {
		syscall.Close(fd)
		return fail("netlink socket should be refused")
	}
	println("applied:", strings.Join(rep.Applied, ", "))
	return 0
}

func errString(err error) string {
	if err == nil {
		return "nil"
	}
	return err.Error()
}

func TestSandbox(t *testing.T) {
	dir := t.TempDir()
	cmd := exec.Command(os.Args[0], "-test.run=^$")
	cmd.Env = append(os.Environ(), "WALLE_HARDEN_CHILD="+dir)
	out, err := cmd.CombinedOutput()
	t.Logf("%s", out)
	if err != nil {
		t.Fatalf("child failed: %v", err)
	}
}

func TestFilterIsWellFormed(t *testing.T) {
	f := buildFilter()
	if len(f) > 4096 {
		t.Fatal("filter too long")
	}
	for i, ins := range f {
		if ins.Code == bpfJeqK && (i+1+int(ins.Jt) >= len(f) || i+1+int(ins.Jf) >= len(f)) {
			t.Fatalf("jump out of range at %d", i)
		}
	}
}
