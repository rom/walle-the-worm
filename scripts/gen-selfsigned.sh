#!/usr/bin/env bash
# Creates a self-signed TLS certificate for Walle the Worm (testing, LAN
# parties, closed networks). With -c it creates a small local certificate
# authority instead and signs the server certificate with it: import
# ca.pem into your browsers/devices once and every certificate made with
# that CA is trusted.
#
# Usage: scripts/gen-selfsigned.sh [-o DIR] [-d DAYS] [-t ec|rsa] [-c] [-f] [NAME...]
#   -o DIR    output directory                     (default: ./certs, or /etc/walle/tls as root)
#   -d DAYS   validity in days                     (default: 397)
#   -t TYPE   key type: ec (P-256) or rsa (3072)   (default: ec)
#   -c        use (and create if needed) a local CA in DIR/ca.pem + DIR/ca-key.pem
#   -f        overwrite existing files
#   NAME...   DNS names or IP addresses            (default: localhost, this host, 127.0.0.1, ::1)
#
# Writes DIR/fullchain.pem and DIR/privkey.pem; point "tls.certFile" and
# "tls.keyFile" (or -tls-cert / -tls-key) at them.
set -euo pipefail

out=./certs
[ "$(id -u)" -eq 0 ] && out=/etc/walle/tls
days=397 type=ec useca=0 force=0
while getopts "o:d:t:cfh" o; do
  case "$o" in
    o) out=$OPTARG ;;
    d) days=$OPTARG ;;
    t) type=$OPTARG ;;
    c) useca=1 ;;
    f) force=1 ;;
    *) sed -n '2,20p' "$0"; exit 1 ;;
  esac
done
shift $((OPTIND - 1))
command -v openssl >/dev/null || { echo "openssl is required" >&2; exit 1; }
case "$days" in ''|*[!0-9]*) echo "bad -d $days" >&2; exit 1 ;; esac

names=("$@")
if [ ${#names[@]} -eq 0 ]; then
  names=(localhost "$(hostname -s 2>/dev/null || hostname)" 127.0.0.1 ::1)
  fq=$(hostname -f 2>/dev/null || true)
  [ -n "$fq" ] && [ "$fq" != "${names[1]}" ] && names+=("$fq")
fi

san=""
for n in "${names[@]}"; do
  case "$n" in
    *[!A-Za-z0-9.:*-]*) echo "bad name: $n" >&2; exit 1 ;;
  esac
  if [[ "$n" =~ ^[0-9.]+$ || "$n" == *:* ]]; then san+="IP:$n,"; else san+="DNS:$n,"; fi
done
san=${san%,}

mkdir -p "$out"
chmod 0750 "$out"
cert=$out/fullchain.pem key=$out/privkey.pem
if [ -e "$cert" ] && [ "$force" -ne 1 ]; then echo "$cert exists (use -f to overwrite)" >&2; exit 1; fi

newkey() {
  if [ "$type" = rsa ]; then openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072 -out "$1" 2>/dev/null
  else openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -out "$1"; fi
  chmod 0640 "$1"
}

umask 077
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
newkey "$tmp/key.pem"

if [ "$useca" -eq 1 ]; then
  if [ ! -f "$out/ca.pem" ]; then
    echo "creating local CA in $out/ca.pem"
    newkey "$out/ca-key.pem"
    chmod 0600 "$out/ca-key.pem"
    openssl req -x509 -new -key "$out/ca-key.pem" -sha256 -days 3650 -subj "/CN=Walle the Worm local CA" \
      -addext "basicConstraints=critical,CA:TRUE,pathlen:0" -addext "keyUsage=critical,keyCertSign,cRLSign" \
      -out "$out/ca.pem"
    chmod 0644 "$out/ca.pem"
  fi
  openssl req -new -key "$tmp/key.pem" -subj "/CN=${names[0]}" -out "$tmp/req.csr"
  cat > "$tmp/ext.cnf" <<EXT
basicConstraints=critical,CA:FALSE
keyUsage=critical,digitalSignature,keyEncipherment
extendedKeyUsage=serverAuth
subjectAltName=$san
EXT
  openssl x509 -req -in "$tmp/req.csr" -CA "$out/ca.pem" -CAkey "$out/ca-key.pem" -CAcreateserial \
    -days "$days" -sha256 -extfile "$tmp/ext.cnf" -out "$tmp/cert.pem" 2>/dev/null
  cat "$tmp/cert.pem" "$out/ca.pem" > "$tmp/fullchain.pem"
else
  openssl req -x509 -new -key "$tmp/key.pem" -sha256 -days "$days" -subj "/CN=${names[0]}" \
    -addext "subjectAltName=$san" -addext "basicConstraints=critical,CA:FALSE" \
    -addext "keyUsage=critical,digitalSignature,keyEncipherment" -addext "extendedKeyUsage=serverAuth" \
    -out "$tmp/fullchain.pem"
fi

install -m 0644 "$tmp/fullchain.pem" "$cert"
install -m 0640 "$tmp/key.pem" "$key"
if getent group walle >/dev/null 2>&1 && [ "$(id -u)" -eq 0 ]; then
  chgrp walle "$out" "$key"
fi
echo "certificate: $cert"
echo "private key: $key"
echo "names:       $san"
openssl x509 -in "$cert" -noout -enddate
[ "$useca" -eq 1 ] && echo "import $out/ca.pem into your browsers to trust it"
echo "start with:  walle -tls-cert $cert -tls-key $key -port 8443"
