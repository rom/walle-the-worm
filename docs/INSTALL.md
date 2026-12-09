# Installation

* [Requirements](#requirements)
* [Building](#building)
* [Quick install (systemd)](#quick-install-systemd)
* [Manual installation](#manual-installation)
* [TLS certificates](#tls-certificates)
* [Ports below 1024](#ports-below-1024)
* [Behind a reverse proxy](#behind-a-reverse-proxy)
* [SELinux and AppArmor](#selinux-and-apparmor)
* [Updating, backup, removal](#updating-backup-removal)
* [Troubleshooting](#troubleshooting)

## Requirements

* **To run:** Linux on x86-64 or arm64. Any distribution: the binary is
  static and needs no libraries. For the full sandbox, kernel 6.7 or newer
  (Landlock network rules; 6.12+ adds scopes); older kernels run with the
  layers they support. systemd 247+ for every option in the unit. Other
  operating systems that Go supports (macOS, BSD) can run the server, but
  without the Linux hardening.
* **To build:** Go 1.24 or newer and `make`. Node.js 20+ only for the
  client tests.
* **Players:** a current browser (Chrome, Edge, Firefox, Safari; desktop or
  mobile).

## Building

```bash
git clone https://github.com/rom/walle-the-worm.git
cd walle-the-worm
make build        # → bin/walle
make test         # gofmt, go vet, Go and Node tests
./bin/walle       # try it: http://localhost:8080/
```

`make dist` builds release archives for linux/amd64 and linux/arm64 in
`dist/`, each with the binary, docs, configuration examples, deployment
files and scripts. To build for another platform:
`GOOS=linux GOARCH=arm64 make build`.

## Quick install (systemd)

`scripts/install.sh` sets everything up the recommended way:

```bash
make build
sudo scripts/install.sh -c -e
```

* `-c` creates a self-signed certificate in `/etc/walle/tls` (skip it if
  you will use Let's Encrypt or your own certificate),
* `-e` enables and starts the service,
* `-s` also builds and loads the SELinux policy, `-a` the AppArmor profile,
* `-b FILE` installs another binary (for example from `make dist`),
* `-u` uninstalls (keeps configuration and high scores).

It creates:

| Path | Purpose |
|------|---------|
| user and group `walle` | system account without shell or home |
| `/usr/local/bin/walle` | the server |
| `/etc/walle/walle.json` | configuration; never overwritten by re-running the script |
| `/etc/walle/tls/` | `fullchain.pem`, `privkey.pem` (group `walle`, key `0640`) |
| `/var/lib/walle/` | high scores (`0700`, owned by `walle`) |
| `/var/lib/walle-acme/` | webroot for Let's Encrypt challenges |
| `/etc/systemd/system/walle.service` | the hardened unit |
| `/etc/systemd/system/walle-certs-reload.{path,service}` | reload on certificate change |
| `/usr/local/share/doc/walle/` | this documentation |

The configuration it installs depends on whether a certificate exists:

* with a certificate: [`configs/walle.json`](../configs/walle.json), HTTPS
  on **8443**, plain HTTP on **8080** redirecting to it;
* without: [`configs/walle-plain.json`](../configs/walle-plain.json), plain
  HTTP on **8080**.

Then:

```bash
systemctl status walle
journalctl -u walle -f
systemd-analyze security walle.service
```

To use the standard ports 80 and 443, see
[Ports below 1024](#ports-below-1024).

## Manual installation

The steps `install.sh` performs, for other init systems or containers:

```bash
sudo useradd --system --home-dir /var/lib/walle --shell /usr/sbin/nologin walle
sudo install -m 0755 bin/walle /usr/local/bin/walle
sudo install -d -m 0750 -g walle /etc/walle /etc/walle/tls
sudo install -d -m 0700 -o walle -g walle /var/lib/walle
sudo install -m 0640 -g walle configs/walle-plain.json /etc/walle/walle.json
sudo -u walle walle -config /etc/walle/walle.json -check-config
sudo -u walle walle -config /etc/walle/walle.json
```

Started as **root**, the server switches to `hardening.user` itself after
opening its ports, so it can bind ports 80 and 443 without any capability
tricks:

```bash
sudo walle -port 443 -redirect-port 80 -user walle -data-dir /var/lib/walle \
     -tls-cert /etc/walle/tls/fullchain.pem -tls-key /etc/walle/tls/privkey.pem
```

### Containers

The binary is static, so it runs in a minimal image (even `scratch`). Run
it as a non-root user, give it a writable volume for the data directory
(`-data-dir /data`) and publish its port. The container runtime's default
seccomp profile may refuse some of the calls the built-in sandbox uses to
install itself; those layers are then logged as skipped and the runtime's
own confinement applies instead (`-strict-hardening` would refuse to
start).

## TLS certificates

The server serves HTTPS as soon as `tls.certFile` and `tls.keyFile` (or
`-tls-cert`/`-tls-key`) are set. Certificates are PEM files: the full chain
(server certificate first) and the private key (EC or RSA, PKCS#1, PKCS#8
or SEC 1). They are reloaded without a restart on `SIGHUP`
(`systemctl reload walle`) and when the files change
(`tls.reloadInterval`, default 5 minutes).

### Self-signed (testing, LAN, closed networks)

```bash
scripts/gen-selfsigned.sh                          # ./certs, for localhost and this host
sudo scripts/gen-selfsigned.sh game.lan 192.168.1.10  # as root: /etc/walle/tls
scripts/gen-selfsigned.sh -o certs -d 825 -t rsa game.lan
```

Browsers warn about self-signed certificates. To avoid the warning on
devices you control, create a small local certificate authority once with
`-c`, import its `ca.pem` into the browsers or devices, and sign every
certificate with it:

```bash
sudo scripts/gen-selfsigned.sh -c game.lan    # creates /etc/walle/tls/ca.pem once
```

Options: `-o DIR` output directory, `-d DAYS` validity (default 397, the
maximum browsers accept), `-t ec|rsa` key type, `-c` local CA, `-f`
overwrite. Without names it covers `localhost`, the host name,
`127.0.0.1` and `::1`.

### Let's Encrypt

Needs a public DNS name that points to the server, port 80 reachable from
the internet, and `certbot` (`apt install certbot`, `dnf install certbot`).

```bash
sudo scripts/letsencrypt.sh -d game.example.com -m you@example.com
```

The script:

1. requests an ECDSA certificate named `walle` with certbot,
2. installs a **deploy hook** (`/etc/letsencrypt/renewal-hooks/deploy/walle.sh`)
   that copies each renewed certificate to `/etc/walle/tls` with the right
   owner, mode and SELinux label, and reloads the server,
3. runs the hook once and prints the configuration to use.

Renewal runs automatically (certbot's systemd timer or cron job) and needs
no downtime.

Modes:

* **webroot** (default, `-w DIR`, default `/var/lib/walle-acme`): certbot
  writes the challenge files, the game's plain HTTP listener
  (`tls.redirectPort` + `tls.acmeWebroot`) serves them. The server must
  already run with port 80 reaching its redirect listener. For the very
  first certificate you can start it on plain HTTP or use standalone mode.
* **standalone** (`-s`): certbot listens on port 80 itself; nothing else
  may use port 80 at that moment.
* `-t` uses the staging environment (for testing), `-n` is a dry run.

A typical first setup:

```bash
sudo scripts/install.sh                               # plain HTTP config
sudo scripts/letsencrypt.sh -s -d game.example.com -m you@example.com
sudoedit /etc/walle/walle.json                         # paste the printed "tls" block
sudo systemctl enable --now walle walle-certs-reload.path
```

## Ports below 1024

The unit runs the server as `walle` without any capability, so by default
it can only use ports from 1024 up (8080, 8443). There are four ways to
serve on the standard ports 80 and 443; pick one.

**1. Port forwarding (recommended).** The server keeps its unprivileged
ports and the firewall forwards to them. With nftables:

```bash
sudo nft add table ip walle
sudo nft add chain ip walle prerouting '{ type nat hook prerouting priority dstnat; }'
sudo nft add rule ip walle prerouting tcp dport 80 redirect to :8080
sudo nft add rule ip walle prerouting tcp dport 443 redirect to :8443
```

(the same for `ip6`; with firewalld:
`firewall-cmd --add-forward-port=port=443:proto=tcp:toport=8443 --permanent`.)
Set `"publicPort": 443` in the `tls` section, so that the HTTP listener
redirects to `https://host/` and not to `https://host:8443/`.

**2. Grant the capability for start-up only.** In
`systemctl edit walle.service`:

```ini
[Service]
CapabilityBoundingSet=CAP_NET_BIND_SERVICE
AmbientCapabilities=CAP_NET_BIND_SERVICE
PrivateUsers=no
SocketBindAllow=tcp:80
SocketBindAllow=tcp:443
```

and set `"port": 443` and `"tls": {"redirectPort": 80, ...}`. The server
drops the capability as soon as its sockets are open, before it serves the
first request.

**3. Lower the unprivileged port range** for the whole host:
`sysctl net.ipv4.ip_unprivileged_port_start=80` (persist in
`/etc/sysctl.d/`). Simple, but it applies to every user.

**4. A reverse proxy** on 80/443 that forwards to the game (next section).

## Behind a reverse proxy

Let the proxy terminate TLS and forward to `127.0.0.1:8080`. Tell the game
which proxy to trust, so rate limits and logs see the real client address:

```json
{ "listen": "127.0.0.1", "port": 8080, "trustedProxies": ["127.0.0.1/32", "::1/128"] }
```

The proxy must pass the original `Host` header (the API compares it with the
browser's `Origin`) and set `X-Forwarded-For`.

nginx:

```nginx
location / {
    proxy_pass http://127.0.0.1:8080;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

Caddy:

```
game.example.com {
    reverse_proxy 127.0.0.1:8080
}
```

To show the game inside another site's `<iframe>`, add that site to
`frameAncestors`. For the arcade launcher see [ARCADE.md](ARCADE.md).

## SELinux and AppArmor

On Fedora, RHEL and derivatives (SELinux enforcing):

```bash
sudo dnf install selinux-policy-devel policycoreutils-python-utils
sudo deploy/selinux/build.sh 8080 8443     # the ports you use
sudo systemctl restart walle
ps -eZ | grep walle                        # → system_u:system_r:walle_t:s0
```

On Debian, Ubuntu and SUSE (AppArmor):

```bash
sudo install -m 0644 deploy/apparmor/usr.local.bin.walle /etc/apparmor.d/
sudo apparmor_parser -r /etc/apparmor.d/usr.local.bin.walle
sudo systemctl restart walle
sudo aa-status | grep walle
```

Both are optional; the service is confined by systemd and its own
sandbox either way. See [SECURITY.md](SECURITY.md).

## Updating, backup, removal

* **Update:** `git pull && make build && sudo scripts/install.sh && sudo systemctl restart walle`.
  The configuration and the high scores are kept.
* **Backup:** `/var/lib/walle/scores.json` (the lists) and
  `/var/lib/walle/round.key` (the token key; without it, rounds running
  during a restore just cannot be submitted). `/etc/walle` for the
  configuration and certificates.
* **Reset the high scores:** stop the service and delete
  `/var/lib/walle/scores.json`.
* **Remove:** `sudo scripts/install.sh -u`, then delete `/etc/walle`,
  `/var/lib/walle` and the `walle` user if you want everything gone.

## Troubleshooting

| Symptom | Cause and fix |
|---------|---------------|
| `bind: permission denied` | port below 1024 without privileges: see [Ports below 1024](#ports-below-1024); also check `SocketBindAllow` in the unit |
| `bind: address already in use` | another program uses the port: `ss -ltnp 'sport = :8080'` |
| `hardening layers skipped: landlock: …` | old kernel, Landlock not in the `lsm=` boot parameter, or an outer sandbox; harmless unless you set `strict` |
| `landlock: open …: permission denied` | the data, certificate or webroot directory is not readable by the service user |
| browser: "Your connection is not private" | self-signed certificate: use a local CA (`-c`) or Let's Encrypt |
| scores are not saved (HTTP 403) | the request's `Origin` does not match the `Host` the server sees: the reverse proxy must pass `Host` |
| scores rejected (HTTP 422) | the round token expired (`maxRound`) or the score failed the plausibility checks; see the server log |
| no sound | browsers allow audio only after the first click or key press; check the ♪ button and Settings → Sound |
| SELinux denials | `ausearch -m avc -c walle`, and `restorecon -Rv /etc/walle /var/lib/walle /usr/local/bin/walle` |
