#!/usr/bin/env bash
# Installs Walle the Worm as a hardened systemd service.
#
# Usage: sudo scripts/install.sh [-b BINARY] [-e] [-s] [-a] [-c] [-u] [-h]
#   -b BINARY  binary to install (default bin/walle; run "make build" first)
#   -e         enable and start the service (and the certificate watcher)
#   -s         build and load the SELinux policy (needs selinux-policy-devel)
#   -a         install and load the AppArmor profile
#   -c         generate a self-signed certificate in /etc/walle/tls if none
#              exists (the TLS configuration is then installed)
#   -u         uninstall (keeps /var/lib/walle, the high scores, and
#              /etc/walle; remove those by hand to delete everything)
#
# What is installed:
#   /usr/local/bin/walle                    the server (static binary)
#   /etc/walle/walle.json                   configuration (never overwritten)
#   /etc/walle/tls/                         certificates (scripts/gen-selfsigned.sh,
#                                           scripts/letsencrypt.sh)
#   /etc/systemd/system/walle.service       the hardened unit
#   /etc/systemd/system/walle-certs-reload.{path,service}
#   /var/lib/walle                          high scores (StateDirectory)
#   /var/lib/walle-acme                     ACME HTTP-01 webroot
#   /usr/local/share/doc/walle              documentation
set -euo pipefail

here=$(cd "$(dirname "$0")/.." && pwd)
bin=$here/bin/walle enable=0 selinux=0 apparmor=0 selfsigned=0 uninstall=0
while getopts "b:esacuh" o; do
  case "$o" in
    b) bin=$OPTARG ;;
    e) enable=1 ;;
    s) selinux=1 ;;
    a) apparmor=1 ;;
    c) selfsigned=1 ;;
    u) uninstall=1 ;;
    *) sed -n '2,23p' "$0"; exit 1 ;;
  esac
done
[ "$(id -u)" -eq 0 ] || { echo "run as root (sudo $0)" >&2; exit 1; }
have_systemd=0; [ -d /run/systemd/system ] && have_systemd=1

if [ "$uninstall" = 1 ]; then
  if [ "$have_systemd" = 1 ]; then
    systemctl disable --now walle.service walle-certs-reload.path 2>/dev/null || true
  fi
  rm -f /etc/systemd/system/walle.service /etc/systemd/system/walle-certs-reload.path \
        /etc/systemd/system/walle-certs-reload.service /usr/local/bin/walle \
        /etc/letsencrypt/renewal-hooks/deploy/walle.sh
  rm -rf /usr/local/share/doc/walle
  [ "$have_systemd" = 1 ] && systemctl daemon-reload
  if command -v semodule >/dev/null && semodule -l 2>/dev/null | grep -qw walle; then
    semodule -r walle || true
  fi
  if [ -f /etc/apparmor.d/usr.local.bin.walle ]; then
    apparmor_parser -R /etc/apparmor.d/usr.local.bin.walle 2>/dev/null || true
    rm -f /etc/apparmor.d/usr.local.bin.walle
  fi
  echo "Walle the Worm removed. Kept: /etc/walle (configuration, certificates), /var/lib/walle (high scores)."
  exit 0
fi

[ -x "$bin" ] || { echo "$bin not found: run 'make build' first or pass -b" >&2; exit 1; }
"$bin" -version

# 1. the service account: no shell, no home, no login
if ! getent group walle >/dev/null; then groupadd --system walle; fi
if ! getent passwd walle >/dev/null; then
  useradd --system --gid walle --home-dir /var/lib/walle --no-create-home \
          --shell /usr/sbin/nologin --comment "Walle the Worm" walle
fi

# 2. files
install -D -m 0755 -o root -g root "$bin" /usr/local/bin/walle
install -d -m 0750 -o root -g walle /etc/walle
install -d -m 0750 -o root -g walle /etc/walle/tls
install -d -m 0700 -o walle -g walle /var/lib/walle
install -d -m 0755 -o root -g root /var/lib/walle-acme

if [ "$selfsigned" = 1 ] && [ ! -f /etc/walle/tls/fullchain.pem ]; then
  "$here/scripts/gen-selfsigned.sh" -o /etc/walle/tls "$(hostname -f 2>/dev/null || hostname)" localhost
fi
if [ -f /etc/walle/tls/privkey.pem ]; then
  chown root:walle /etc/walle/tls/privkey.pem /etc/walle/tls/fullchain.pem
  chmod 0640 /etc/walle/tls/privkey.pem
  chmod 0644 /etc/walle/tls/fullchain.pem
fi

if [ ! -f /etc/walle/walle.json ]; then
  if [ -f /etc/walle/tls/fullchain.pem ]; then
    src=$here/configs/walle.json      # HTTPS on 8443, redirect + ACME on 8080
  else
    src=$here/configs/walle-plain.json # plain HTTP on 8080
  fi
  install -m 0640 -o root -g walle "$src" /etc/walle/walle.json
  echo "installed /etc/walle/walle.json (from $(basename "$src"))"
else
  echo "keeping existing /etc/walle/walle.json"
fi

install -d -m 0755 /usr/local/share/doc/walle
install -m 0644 "$here"/docs/*.md "$here/README.md" "$here/LICENSE" /usr/local/share/doc/walle/
install -m 0644 "$here/configs/walle.json" /usr/local/share/doc/walle/walle.json.example

# 3. systemd
if [ "$have_systemd" = 1 ]; then
  install -m 0644 "$here"/deploy/systemd/walle.service \
                  "$here"/deploy/systemd/walle-certs-reload.path \
                  "$here"/deploy/systemd/walle-certs-reload.service /etc/systemd/system/
  systemctl daemon-reload
fi

# 4. mandatory access control (optional)
if [ "$selinux" = 1 ]; then
  (cd "$here/deploy/selinux" && ./build.sh)
fi
if [ "$apparmor" = 1 ]; then
  install -m 0644 "$here/deploy/apparmor/usr.local.bin.walle" /etc/apparmor.d/
  apparmor_parser -r /etc/apparmor.d/usr.local.bin.walle
fi

# 5. check and start
runuser -u walle -- /usr/local/bin/walle -config /etc/walle/walle.json -check-config
if [ "$enable" = 1 ] && [ "$have_systemd" = 1 ]; then
  systemctl enable --now walle.service
  [ -f /etc/walle/tls/fullchain.pem ] && systemctl enable --now walle-certs-reload.path
  systemctl --no-pager status walle.service | head -5 || true
else
  echo "start with: systemctl enable --now walle.service"
fi
echo "Done. Check the sandbox with: systemd-analyze security walle.service"
