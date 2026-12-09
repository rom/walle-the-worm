#!/usr/bin/env bash
# Builds and installs the SELinux policy module for Walle the Worm, labels
# its files and its ports. Run as root on an SELinux system (Fedora, RHEL,
# CentOS Stream, Rocky, Alma) after scripts/install.sh.
#
# Usage: deploy/selinux/build.sh [PORT...]      (default ports: 8080 8443)
# Needs: selinux-policy-devel (make, checkmodule), policycoreutils-python-utils (semanage)
set -euo pipefail
cd "$(dirname "$0")"
[ "$(id -u)" -eq 0 ] || { echo "run as root" >&2; exit 1; }
command -v semodule >/dev/null || { echo "SELinux tools not found" >&2; exit 1; }
[ -f /usr/share/selinux/devel/Makefile ] || { echo "install selinux-policy-devel" >&2; exit 1; }

ports=("$@")
[ ${#ports[@]} -gt 0 ] || ports=(8080 8443)

make -f /usr/share/selinux/devel/Makefile walle.pp
semodule -i walle.pp

for p in "${ports[@]}"; do
  case "$p" in *[!0-9]*) echo "bad port $p" >&2; exit 1 ;; esac
  # http_port_t already covers 80/443/8080/8443 on most systems; a port
  # can only have one type, so modify when it is defined already.
  if semanage port -l | awk '{print $NF}' | tr ',' '\n' | grep -qx "$p"; then
    echo "port $p already has a type: $(semanage port -l | grep -w "$p" | awk '{print $1}' | head -1) (walle_t may bind http_port_t)"
  else
    semanage port -a -t walle_port_t -p tcp "$p"
  fi
done

restorecon -Rv /usr/local/bin/walle /etc/walle /var/lib/walle 2>/dev/null || true
[ -d /var/lib/walle-acme ] && restorecon -Rv /var/lib/walle-acme
echo "SELinux module walle installed. Restart the service: systemctl restart walle"
echo "Check denials with: ausearch -m AVC -ts recent -c walle"
