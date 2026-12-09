# Security and hardening

Walle the Worm is a public web service, so it assumes it will be attacked.
Defence is layered: the server confines itself from the inside, systemd
confines it from the outside, and an SELinux or AppArmor policy adds
mandatory access control on top. Each layer still holds if another one is
missing or broken.

```
  ┌─ SELinux (walle_t) or AppArmor profile ───────────────────────────┐
  │ ┌─ systemd unit ────────────────────────────────────────────────┐ │
  │ │ own user, no capabilities, read-only OS, private /tmp and     │ │
  │ │ /dev, syscall filter, address families, SocketBind*, quotas   │ │
  │ │ ┌─ walle process (internal/harden) ─────────────────────────┐ │ │
  │ │ │ setresuid, empty bounding set, no capabilities,           │ │ │
  │ │ │ no_new_privs, rlimits, Landlock (files, TCP, scopes),     │ │ │
  │ │ │ seccomp deny list                                         │ │ │
  │ │ │ ┌─ application ─────────────────────────────────────────┐ │ │ │
  │ │ │ │ CSP and security headers, write checks, rate limits,  │ │ │ │
  │ │ │ │ signed round tokens, size and time limits, TLS 1.2+   │ │ │ │
  │ │ │ └───────────────────────────────────────────────────────┘ │ │ │
  │ │ └───────────────────────────────────────────────────────────┘ │ │
  │ └───────────────────────────────────────────────────────────────┘ │
  └───────────────────────────────────────────────────────────────────┘
```

## 1. Inside the process (`internal/harden`)

After the configuration is read, the score store is opened, the certificate
is loaded and the listening sockets are open, the server needs very little:
read and write files in its data directory, read the certificates and ACME
challenges, accept connections. `harden.Apply` takes everything else away,
in this order. Each step is applied to **all threads** of the Go runtime
with `syscall.AllThreadsSyscall`, so no thread keeps old privileges.

| Layer | What it does |
|-------|--------------|
| rlimits | `RLIMIT_CORE=0` (no core dumps with secrets in them), `RLIMIT_FSIZE` (`hardening.maxFileSize`, default 64 MiB) |
| user switch | only when started as root: chown the data directory to the new user, set and lock the `NOROOT`, `NO_SETUID_FIXUP` and `NO_CAP_AMBIENT_RAISE` securebits, empty the capability bounding set, then `setgroups`/`setresgid`/`setresuid` to `hardening.user` and `hardening.group` |
| capabilities | clear the effective, permitted, inheritable and ambient sets (`hardening.dropCapabilities`). After this, binding port 80 or reading another user's file is impossible even for a former root process |
| no_new_privs | `PR_SET_NO_NEW_PRIVS` (`hardening.noNewPrivs`): set-uid binaries and file capabilities cannot grant anything later. Also required for unprivileged seccomp and Landlock |
| Landlock | see below (`hardening.landlock`) |
| seccomp | see below (`hardening.seccomp`) |

A layer the kernel does not offer (old kernel, Landlock disabled, an outer
sandbox that already forbids the call) is skipped and logged:

```
level=INFO msg=hardening applied="[no core dumps file size limit capabilities dropped no_new_privs landlock ABI 7 seccomp (99 calls denied)]"
level=WARN msg="hardening layers skipped" skipped="[landlock: not supported by the kernel]"
```

With `-strict-hardening` (`hardening.strict`) a missing layer is fatal
instead. Use it in production on a known kernel.

### Landlock

Landlock is the Linux security module for unprivileged sandboxing
(kernel 5.13+; network rules 6.7+; scopes 6.12+). The server uses the
highest ABI the kernel offers (up to 7) and creates a ruleset that
**handles every access right** the ABI knows, then allows only:

| Path | Access |
|------|--------|
| `dataDir` | read, write, create, remove, rename, truncate files |
| directories of `tls.certFile` and `tls.keyFile` (and their symlink targets, for Let's Encrypt's `live/` → `archive/`) | read |
| `tls.acmeWebroot` | read |
| `staticDir` (development only) | read |

Everything else on the file system, including `/etc/passwd`, `/proc/*/…`
of other processes and `/tmp`, is denied. Directories are used rather than
files so certificate renewals that replace the files keep working.

Network (ABI 4+): `bind` and `connect` on TCP are handled with **no port
allowed**. The listeners were opened before the sandbox, so they keep
working, but the process can never open another listening port, and never
connect anywhere: a compromised server cannot reach your internal network,
a database, or an attacker's command server over TCP.

Scopes (ABI 6+): the process cannot send signals to processes outside its
sandbox and cannot connect to abstract Unix sockets outside it (D-Bus,
systemd's private sockets, X11).

### seccomp

A classic BPF filter, installed with `SECCOMP_FILTER_FLAG_TSYNC` so it
covers every thread. It is a deny list: a Go web server uses a wide and
changing set of system calls, and an allow list that misses one would
crash the server in production. The denied calls fail with `EPERM` (they
do not kill the process), so libraries that probe for features degrade
gracefully. Calls from a foreign architecture (for example the 32-bit
`int 0x80` entry on x86-64) kill the process.

Denied (99 calls on x86-64, 77 on arm64, which lacks the legacy calls), grouped:

* running programs: `execve`, `execveat`. The server never starts a
  process, so even full remote code execution cannot launch a shell.
* other processes: `ptrace`, `process_vm_readv/writev`, `kcmp`,
  `pidfd_getfd`, `pidfd_open`, `process_madvise`
* kernel: `init_module`, `finit_module`, `delete_module`, `kexec_*`,
  `reboot`, `bpf`, `perf_event_open`, `userfaultfd`, `iopl`, `ioperm`,
  `modify_ldt`, `swapon/off`, `acct`, `quotactl`, `syslog`, keyring calls,
  `io_uring_*`, `open_by_handle_at`, `memfd_create`, NUMA calls,
  obsolete calls such as `uselib`, `_sysctl` and `vserver`
* mounts and namespaces: `mount`, `umount2`, `pivot_root`, `chroot`,
  `unshare`, `setns`, `open_tree`, `move_mount`, `fsopen`, `fsmount`, ...
* clock and identity: `settimeofday`, `clock_settime`, `adjtimex`,
  `sethostname`, `setdomainname`
* privileges: every `set*uid`/`set*gid` call, `setgroups`, `capset`,
  `personality`
* the sandbox itself: the three `landlock_*` calls (seccomp filters can
  only be stacked, never removed, so they need no rule)
* file ownership and special files: `chown`, `lchown`, `fchown`,
  `fchownat`, `mknod`, `mknodat`
* processes: `fork` and `vfork` (Go uses `clone` for threads)
* `socket()` is allowed only for `AF_UNIX`, `AF_INET` and `AF_INET6`:
  netlink, packet sockets, Bluetooth, `AF_ALG` and other rarely used
  families (a common source of kernel exploits) fail with `EPERM`.

`internal/harden/harden_linux_test.go` proves the sandbox works: it runs a
child copy of the test binary, applies the full policy, and checks that
reading `/etc/passwd`, binding a TCP port, executing `/bin/true` and
opening a netlink socket all fail while the data directory stays usable.

## 2. systemd (`deploy/systemd/walle.service`)

The unit runs the server as the dedicated `walle` user and adds:

* **Privileges**: `CapabilityBoundingSet=` (empty), `NoNewPrivileges`,
  `SecureBits=noroot-locked`, `RestrictSUIDSGID`, `PrivateUsers`.
* **File system**: `ProtectSystem=strict` (the whole OS read-only),
  `ProtectHome`, `PrivateTmp`, `PrivateDevices`, `ProtectProc=invisible`,
  `ProcSubset=pid`, `InaccessiblePaths` for `/root`, `/home`, `/opt`, ...,
  `NoExecPaths=/` with `ExecPaths=/usr/local/bin/walle` (nothing else can be
  executed), `ReadWritePaths=/var/lib/walle` only, `UMask=0077`.
* **Kernel**: `ProtectKernelTunables/Modules/Logs`, `ProtectControlGroups`,
  `ProtectClock`, `ProtectHostname`, `LockPersonality`,
  `MemoryDenyWriteExecute`, `RestrictRealtime`, `RestrictNamespaces`,
  `PrivateIPC`, `KeyringMode=private`.
* **Network**: `RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX`,
  `SocketBindDeny=any` plus `SocketBindAllow` for the game's ports only.
* **System calls**: `SystemCallFilter=@system-service` minus
  `@privileged @mount @debug ...`, plus the calls the built-in sandbox needs
  to install itself; `SystemCallArchitectures=native`.
* **Resources**: `MemoryMax=512M`, `TasksMax=128`, `CPUQuota=200%`,
  `LimitNOFILE=8192`, `LimitCORE=0`.

Check the result with:

```bash
systemd-analyze security walle.service
```

Expect a low exposure score; the remaining points are for things a network
server needs (`AF_INET`, a few system call groups).

If you change `port` or `tls.redirectPort`, update `SocketBindAllow`. For
ports below 1024 see [INSTALL.md](INSTALL.md#ports-below-1024).

## 3. Mandatory access control

### SELinux (`deploy/selinux`)

A policy module that puts the server into its own domain `walle_t`:

| Type | Files |
|------|-------|
| `walle_exec_t` | `/usr/local/bin/walle` |
| `walle_etc_t` | `/etc/walle` (read only) |
| `walle_cert_t` | `/etc/walle/tls` (read only) |
| `walle_var_lib_t` | `/var/lib/walle` (read/write) |
| `walle_acme_t` | `/var/lib/walle-acme` (read only; certbot writes it) |
| `walle_port_t` | the game's ports |

`walle_t` may bind its ports and the HTTP ports, accept connections, and
read or write exactly the types above. It may not connect to any port,
execute anything, or read users' files. Install it with:

```bash
sudo deploy/selinux/build.sh 8080 8443
```

It needs `selinux-policy-devel` and `policycoreutils-python-utils`.
`build.sh` compiles and loads the module, labels the ports with `semanage`
and the files with `restorecon`. Check for denials with
`ausearch -m avc -c walle`.

### AppArmor (`deploy/apparmor/usr.local.bin.walle`)

For Debian, Ubuntu and SUSE. The profile allows TCP over IPv4/IPv6,
reading the configuration and certificates, and writing the data
directory; it denies execution, `ptrace`, mounts, raw sockets and the rest
of the file system:

```bash
sudo install -m 0644 deploy/apparmor/usr.local.bin.walle /etc/apparmor.d/
sudo apparmor_parser -r /etc/apparmor.d/usr.local.bin.walle
```

`scripts/install.sh -s` (SELinux) and `-a` (AppArmor) do this for you.

## 4. Application level

* **Content Security Policy**: `default-src 'self'`, no inline script or
  style anywhere in the client, no `eval`, `object-src 'none'`,
  `base-uri 'none'`, `form-action 'self'`, `frame-ancestors` from the
  configuration (`'self'` by default). A successful HTML injection still
  cannot run script.
* `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`,
  `Cross-Origin-Resource-Policy: same-origin`, a restrictive
  `Permissions-Policy`, `X-Frame-Options`, and HSTS over HTTPS.
* **Write requests** (`POST /api/...`) must be JSON, under 4 KiB, from the
  same origin (`Origin` and `Sec-Fetch-Site` are checked: cross-site
  request forgery is refused), and are rate limited per client address.
  `X-Forwarded-For` is ignored unless the peer is in `trustedProxies`, so
  clients cannot dodge the limit by inventing addresses.
* **Scores** need a signed, single-use, time-limited round token and pass
  plausibility checks (see [DESIGN.md](DESIGN.md#high-scores-and-cheating)).
* **Limits**: read, write and idle timeouts, a header size limit, and
  bounded JSON decoding with unknown fields rejected.
* **TLS**: TLS 1.2+ only, AEAD cipher suites, X25519MLKEM768/X25519/P-256,
  HSTS, certificate hot reload (no restart needed after a renewal).
* **Files**: the data directory is `0700`, `scores.json` and `round.key`
  are `0600`, and writes are atomic.
* **Supply chain**: one dependency (`golang.org/x/sys`), a static binary
  (`CGO_ENABLED=0`, no libc), built with `-trimpath`; the web client has no
  third-party code at all, and the fonts are bundled, so the page makes no
  requests to other sites.

## Reporting a vulnerability

Please open a private security advisory on the GitHub repository rather
than a public issue.
