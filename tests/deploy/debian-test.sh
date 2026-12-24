#!/usr/bin/env bash
# Installs the packaged release on Debian 13, the system the guide recommends (ci-deploy.sh runs on the Ubuntu
# of the CI runner). A throwaway container with systemd: nothing is installed on this machine, only Docker is needed.
#   bash tests/deploy/debian-test.sh [archive]
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")/../.."

archive="${1:-$(ls release/spuntino-v*-linux-x64.tar.gz)}"
base_name="$(basename "$archive" .tar.gz)"
version="${base_name#spuntino-v}"
version="${version%-linux-x64}"
name="spuntino-debian-test-$$"
image=spuntino-debian-test
DOMAIN=spuntino.test

step() { printf '\n\033[1;34m### %s\033[0m\n' "$*"; }
fail() {
  echo "FALLITO: $*" >&2
  docker exec "$name" journalctl -u spuntino -u postgresql@17-main -u caddy -n 60 --no-pager >&2 || true
  exit 1
}
trap 'docker rm -f "$name" >/dev/null 2>&1 || true' EXIT
# A shell in the container; the script comes from stdin.
inside() { docker exec -i "$name" bash -euo pipefail -s -- "$@"; }

step "Debian 13 con systemd"
docker build -q -t "$image" - >/dev/null <<'EOF'
FROM debian:13
RUN apt-get update -qq && apt-get install -y -qq systemd systemd-sysv dbus sudo iproute2 ca-certificates curl >/dev/null
STOPSIGNAL SIGRTMIN+3
CMD ["/sbin/init"]
EOF
docker run -d --name "$name" --privileged --tmpfs /run --tmpfs /run/lock "$image" >/dev/null
for _ in $(seq 1 60); do
  state="$(docker exec "$name" systemctl is-system-running 2>/dev/null || true)"
  [[ "$state" =~ ^(running|degraded)$ ]] && break
  sleep 1
done
[[ "$state" =~ ^(running|degraded)$ ]] || fail "systemd non parte: $state"
docker exec -i "$name" tar -xz --no-same-owner -C /root <"$archive"

step "install.sh"
inside "$base_name" "$DOMAIN" <<'EOF' || fail "installazione"
"/root/$1/deploy/install.sh" --domain "$2" --tls internal --no-firewall --admin ciadmin --yes </dev/null | tee /root/install.log
grep -q '^Password temporanea: ' /root/install.log
EOF

step "PostgreSQL 17, servizio e HTTPS"
inside "$version" "$DOMAIN" <<'EOF' || fail "servizio dopo l'installazione"
. /etc/os-release
[ "$ID-$VERSION_ID" = debian-13 ]
[[ "$(sudo -u postgres psql -tAc 'show server_version')" == 17.* ]]
systemctl is-active spuntino caddy
[ "$(spuntino version)" = "$1" ]
curl -fsS -k --resolve "$2:443:127.0.0.1" "https://$2/readyz"
EOF

step "doctor e un backup dentro il servizio"
inside <<'EOF' || fail "doctor o backup"
spuntino doctor | tee /root/doctor.txt || true
for check in database migrazioni pg_dump psql age tar smbclient rclone 'cartella foto' 'cartella backup'; do
  grep -q "^OK   $check:" /root/doctor.txt || { echo "doctor: $check" >&2; exit 1; }
done
spuntino backup run
ls /var/backups/spuntino/*.tar.age
EOF

step "Seconda esecuzione: configurazione invariata"
inside "$base_name" "$DOMAIN" <<'EOF' || fail "seconda esecuzione"
before="$(sha256sum /etc/spuntino/app.env)"
"/root/$1/deploy/install.sh" --domain "$2" --tls internal --no-firewall --admin ciadmin --yes </dev/null >/dev/null
[ "$(sha256sum /etc/spuntino/app.env)" = "$before" ]
systemctl is-active spuntino
EOF

step "Tutto a posto su Debian 13"
