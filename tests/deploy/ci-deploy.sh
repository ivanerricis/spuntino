#!/usr/bin/env bash
# Deploy test on a throwaway Linux machine with systemd (GitHub runner): never run it on a real server.
# Uses the artefact built by deploy/package-release.sh in release/ and checks, for real:
#   install.sh (PostgreSQL, service, Caddy with HTTPS, clock, first admin), login through the proxy,
#   backups inside the service's sandbox (pg_dump, age, tar, smbclient, rclone), update.sh with a new migration,
#   rollback.sh with restore (also repeated), one update at a time, refused older versions, no restart loop on a wrong
#   configuration, the automatic rollback when the new release does not start, the previous release back
#   in service after an error halfway, root never following a link of the service user, and the packages the
#   service installs by itself (rclone on a server updated from an older release).
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")/../.."

[ "${CI:-}" = true ] || {
  echo "solo in CI: questo test installa pacchetti e servizi di sistema" >&2
  exit 1
}

DOMAIN=spuntino.test
work="$(mktemp -d)"
archive="$(ls release/spuntino-v*-linux-x64.tar.gz)"
base_name="$(basename "$archive" .tar.gz)"
version="v$(node -p 'require("./package.json").version')"
https() { curl -fsS -k --resolve "$DOMAIN:443:127.0.0.1" "$@"; }
psql_app() { sudo -u spuntino psql -d spuntino -tAc "$1"; }
step() { printf '\n\033[1;34m### %s\033[0m\n' "$*"; }
fail() {
  echo "FALLITO: $*" >&2
  sudo journalctl -u spuntino -n 60 --no-pager >&2 || true
  exit 1
}

step "Porte 80 e 443 libere"
# Now and then something on the runner's image already listens on 443, and Caddy cannot start: say who, then stop it.
sudo ss -ltnp '( sport = :80 or sport = :443 )'
sudo fuser -k -v 80/tcp 443/tcp || true

step "Cloudflare insieme a Caddy: rifiutato prima di installare qualcosa"
tar -xzf "$archive" -C "$work"
out="$(sudo "$work/$base_name/deploy/install.sh" --domain "$DOMAIN" --cloudflare --proxy caddy --no-firewall --yes 2>&1)" &&
  fail "--cloudflare con --proxy caddy doveva essere rifiutato"
printf '%s\n' "$out"
grep -q 'non si possono usare insieme' <<<"$out" || fail "messaggio di --cloudflare con --proxy caddy"
[ ! -e /etc/spuntino ] && [ ! -e /opt/spuntino ] || fail "qualcosa è stato installato prima del rifiuto"

step "Installazione da una release estratta, dopo una copia interrotta"
# What an older install.sh cut while copying left behind: it must not be taken for the release.
sudo mkdir -p "/opt/spuntino/releases/$version"
sudo cp "$work/$base_name/VERSION" "/opt/spuntino/releases/$version/"
sudo "$work/$base_name/deploy/install.sh" --domain "$DOMAIN" --tls internal --no-firewall --admin ciadmin --yes |
  tee "$work/install.log" || {
  sudo ss -ltnp '( sport = :80 or sport = :443 )' >&2
  fail "installazione"
}
[ "$(readlink -f /opt/spuntino/current)" = "/opt/spuntino/releases/$version" ] || fail "symlink current"
[ -f "/opt/spuntino/releases/$version/deploy/cloudflare-tunnel.sh" ] || fail "cloudflare-tunnel.sh manca nella release"
[ "$(sudo stat -c '%U:%G %a' /etc/spuntino/app.env)" = "root:spuntino 640" ] || fail "permessi di app.env"
[ "$(stat -c '%U' "/opt/spuntino/releases/$version/dist/server/main.js")" = root ] || fail "il codice deve essere di root"
password="$(sed -n 's/^Password temporanea: //p' "$work/install.log")"
[ -n "$password" ] || fail "password temporanea non stampata"
sudo systemd-analyze verify /etc/systemd/system/spuntino.service || fail "unit non valida"
sudo systemd-analyze verify /etc/systemd/system/spuntino-update.service /etc/systemd/system/spuntino-update.path ||
  fail "unit dell'aggiornamento non valide"
[ "$(systemctl is-enabled spuntino-update.path)" = enabled ] || fail "spuntino-update.path non abilitato"
[ "$(sudo stat -c '%U:%G %a' /var/lib/spuntino-update)" = "root:spuntino 750" ] || fail "permessi di /var/lib/spuntino-update"
[ "$(sudo stat -c '%U:%G %a' /var/lib/spuntino/update)" = "spuntino:spuntino 750" ] || fail "permessi di /var/lib/spuntino/update"
[ "$(sudo cat /var/lib/spuntino-update/runner)" = "$version" ] || fail "marcatore dell'aggiornamento dal pannello"
sudo systemd-analyze security spuntino --no-pager | tail -n 1

step "Seconda esecuzione: non deve rompere nulla né cambiare la chiave"
key_before="$(sudo sha256sum /etc/spuntino/app.env)"
sudo "$work/$base_name/deploy/install.sh" --domain "$DOMAIN" --tls internal --no-firewall --admin ciadmin --yes >/dev/null
[ "$(sudo sha256sum /etc/spuntino/app.env)" = "$key_before" ] || fail "app.env riscritto"
# An install for the tunnel, run again without saying so: it would put Caddy in front of TRUST_PROXY=cloudflare.
sudo sed -i 's/^TRUST_PROXY=.*/TRUST_PROXY=cloudflare/' /etc/spuntino/app.env
out="$(sudo "$work/$base_name/deploy/install.sh" --domain "$DOMAIN" --tls internal --no-firewall --yes 2>&1)" &&
  fail "Caddy davanti a TRUST_PROXY=cloudflare doveva essere rifiutato"
grep -q 'ha TRUST_PROXY=cloudflare' <<<"$out" || fail "messaggio di TRUST_PROXY=cloudflare: $out"
sudo sed -i 's/^TRUST_PROXY=.*/TRUST_PROXY=loopback/' /etc/spuntino/app.env

step "HTTPS tramite Caddy: health, header, login"
https "https://$DOMAIN/readyz"
echo
headers="$(https -D - -o /dev/null "https://$DOMAIN/")"
grep -qi '^strict-transport-security: max-age=' <<<"$headers" || fail "HSTS mancante"
grep -qi '^content-security-policy:' <<<"$headers" || fail "CSP mancante"
grep -qi '^cache-control: no-cache' <<<"$headers" || fail "index.html deve essere no-cache"
body="$(jq -nc --arg u ciadmin --arg p "$password" '{identifier: $u, password: $p}')"
login="$(https -D - -o "$work/login.json" -H "Origin: https://$DOMAIN" -H 'Content-Type: application/json' \
  --data "$body" "https://$DOMAIN/api/auth/login")" || fail "login tramite il proxy"
grep -qi '^set-cookie: __Host-' <<<"$login" || fail "cookie __Host- mancante"
grep -qi 'secure' <<<"$(grep -i '^set-cookie:' <<<"$login")" || fail "cookie non Secure"
cat "$work/login.json"
echo
# Wrong Origin: refused (the proxy must not rewrite it).
code="$(curl -s -k -o /dev/null -w '%{http_code}' --resolve "$DOMAIN:443:127.0.0.1" -H 'Origin: https://evil.test' \
  -H 'Content-Type: application/json' --data "$body" "https://$DOMAIN/api/auth/login")"
[ "$code" = 403 ] || fail "Origin estranea accettata ($code)"
# The client address comes from Caddy's X-Forwarded-For: connect through the machine's own LAN address,
# so a wrong password is recorded with that address, not with the proxy's 127.0.0.1.
lan_ip="$(hostname -I | awk '{ print $1 }')"
bad="$(jq -nc '{identifier: "ciadmin", password: "wrong password for the test"}')"
curl -s -k -o /dev/null --resolve "$DOMAIN:443:$lan_ip" -H "Origin: https://$DOMAIN" -H 'Content-Type: application/json' \
  --data "$bad" "https://$DOMAIN/api/auth/login"
recorded="$(psql_app "select ip_prefix from audit_log where action = 'auth.login' and result = 'denied' order by at desc limit 1")"
[ "$recorded" = "${lan_ip%.*}.0/24" ] || fail "indirizzo del client: atteso ${lan_ip%.*}.0/24, registrato $recorded"

step "CLI e doctor"
[ "$(sudo spuntino version)" = "${version#v}" ] || fail "spuntino version"
sudo spuntino doctor | tee "$work/doctor.txt" || true
for check in database migrazioni pg_dump psql age tar smbclient rclone 'cartella foto' 'cartella backup'; do
  grep -q "^OK   $check:" "$work/doctor.txt" || fail "doctor: $check"
done
spuntino version >/dev/null 2>&1 && fail "la CLI non deve girare come utente normale"

step "Backup dentro la sandbox del servizio (stessa unit, ExecStart diverso)"
cat >"$work/smb-auth" <<EOF
username = spuntino
password = $SMB_TEST_PASSWORD
EOF
sudo install -o spuntino -g spuntino -m 0600 "$work/smb-auth" /var/lib/spuntino/ci-smb-auth
cat >"$work/rclone.conf" <<EOF
[spuntino]
type = s3
provider = Minio
access_key_id = spuntino
secret_access_key = $CLOUD_TEST_SECRET_KEY
endpoint = http://127.0.0.1:9010
EOF
sudo install -o spuntino -g spuntino -m 0600 "$work/rclone.conf" /var/lib/spuntino/ci-rclone.conf
rclone_args='--config /var/lib/spuntino/ci-rclone.conf --cache-dir /var/lib/spuntino/rclone-cache --s3-no-check-bucket'
{
  # The [Service] section of the real unit (hardening included), with oneshot commands at its end.
  sed -e 's/^Type=simple/Type=oneshot/' -e '/^Restart/d' -e '/^ExecStart=/d' -e '/^\[Install\]/,$d' \
    /etc/systemd/system/spuntino.service
  echo 'ExecStart=/opt/spuntino/current/node/bin/node --env-file=/etc/spuntino/app.env dist/server/cli.js backup run'
  echo 'ExecStart=/usr/bin/smbclient //127.0.0.1/backups -A /var/lib/spuntino/ci-smb-auth -c "put /etc/hostname ci-probe; ls ci-probe; rm ci-probe"'
  echo "ExecStart=/usr/bin/rclone version"
  echo "ExecStart=/usr/bin/rclone $rclone_args copyto /etc/hostname spuntino:spuntino-test/ci-probe"
  echo "ExecStart=/usr/bin/rclone $rclone_args delete --max-depth 1 --include /ci-probe spuntino:spuntino-test"
} | sudo tee /etc/systemd/system/spuntino-sandbox-test.service >/dev/null
sudo systemctl daemon-reload
sudo systemctl start spuntino-sandbox-test || {
  sudo journalctl -u spuntino-sandbox-test --no-pager >&2
  fail "backup, smbclient o rclone bloccati dalla sandbox"
}
grep -q 'Backup creato' <<<"$(sudo journalctl -u spuntino-sandbox-test --no-pager)" || fail "backup nella sandbox"
sudo rm -f /etc/systemd/system/spuntino-sandbox-test.service /var/lib/spuntino/ci-smb-auth /var/lib/spuntino/ci-rclone.conf
sudo systemctl daemon-reload
[ -z "$(sudo find /var/backups/spuntino /var/lib/spuntino -not -user spuntino)" ] || fail "file non dell'utente spuntino"

# make_release <version> <migration sql> [variant]: a copy of the artefact with one more migration.
#   broken       starts, applies the migrations, then dies
#   no-start     "systemctl start" itself fails
#   no-cli       installing its system files fails halfway, after its unit is already in place
make_release() {
  local v="$1" sql="$2" variant="${3:-}" dir name tag
  name="spuntino-v$v-linux-x64"
  dir="$work/build-$v/$name"
  mkdir -p "$work/build-$v"
  tar -xzf "$archive" -C "$work/build-$v"
  mv "$work/build-$v/$base_name" "$dir"
  echo "$v" >"$dir/VERSION"
  tag="0099_ci_$(echo "$v" | tr -c 'a-z0-9\n' '_')"
  echo "$sql" >"$dir/drizzle/$tag.sql"
  node -e '
    const fs = require("fs"); const f = process.argv[1]; const j = JSON.parse(fs.readFileSync(f, "utf8"));
    j.entries.push({ idx: j.entries.length, version: "7", when: Date.now(), tag: process.argv[2], breakpoints: true });
    fs.writeFileSync(f, JSON.stringify(j, null, 2));' "$dir/drizzle/meta/_journal.json" "$tag"
  case "$variant" in
    broken)
      # Applies the migrations, then dies: /readyz never answers.
      printf '%s\n' 'process.argv.splice(2, 0, "db", "migrate");' 'await import("./cli.js");' 'process.exit(1);' \
        >"$dir/dist/server/main.js"
      ;;
    no-start) sed -i '/^\[Service\]/a ExecStartPre=/bin/false' "$dir/deploy/spuntino.service" ;;
    no-cli)
      echo '# ci-marker' >>"$dir/deploy/spuntino.service"
      rm "$dir/deploy/spuntino-cli"
      ;;
  esac
  tar --owner=0 --group=0 -C "$work/build-$v" -czf "$work/$name.tar.gz" "$name"
  (cd "$work" && sha256sum "$name.tar.gz" >"SHA256SUMS-$v")
}

step "Aggiornamento con una migrazione nuova"

make_release 99.0.1 'CREATE TABLE "ci_update_probe" ("id" integer);'
sudo /opt/spuntino/current/deploy/update.sh --file "$work/spuntino-v99.0.1-linux-x64.tar.gz" --sums "$work/SHA256SUMS-99.0.1"
[ "$(readlink -f /opt/spuntino/current)" = /opt/spuntino/releases/v99.0.1 ] || fail "symlink dopo l'aggiornamento"
[ "$(psql_app "select to_regclass('public.ci_update_probe') is not null")" = t ] || fail "migrazione non applicata"
https "https://$DOMAIN/readyz" >/dev/null || fail "readyz dopo l'aggiornamento"
grep -q "	$version	v99.0.1	/var/backups/spuntino/" /opt/spuntino/update-history.tsv || fail "storico aggiornamenti"
[ "$(psql_app "select trigger from backup_runs order by started_at desc limit 1")" = pre_update ] || fail "backup pre_update"

step "Rollback manuale: ripristina il backup perché lo schema era cambiato"
sudo /opt/spuntino/current/deploy/rollback.sh --yes
[ "$(readlink -f /opt/spuntino/current)" = "/opt/spuntino/releases/$version" ] || fail "symlink dopo il rollback"
[ "$(psql_app "select to_regclass('public.ci_update_probe') is null")" = t ] || fail "il backup non è stato ripristinato"
https "https://$DOMAIN/readyz" >/dev/null || fail "readyz dopo il rollback"

step "Secondo rollback: non torna alla versione appena lasciata"
out="$(sudo /opt/spuntino/current/deploy/rollback.sh --yes 2>&1)" && fail "il secondo rollback doveva fermarsi"
printf '%s\n' "$out"
grep -q 'non trovo da quale versione' <<<"$out" || fail "messaggio del secondo rollback"
[ "$(readlink -f /opt/spuntino/current)" = "/opt/spuntino/releases/$version" ] || fail "release cambiata dal secondo rollback"

step "Un aggiornamento o un rollback alla volta"
lock=/run/spuntino-update.lock
[ "$(sudo stat -c '%U:%G %a' "$lock")" = "root:root 600" ] || fail "permessi del lock"
# After update and rollback nothing, the service included, still holds it.
sudo flock -n "$lock" true || fail "lock rimasto occupato"
sudo flock "$lock" sleep 60 &
holder=$!
for _ in $(seq 1 20); do
  sudo flock -n "$lock" true || break
  sleep 0.5
done
for script in update.sh rollback.sh; do
  out="$(sudo timeout 20 "/opt/spuntino/current/deploy/$script" v99.0.1 2>&1)" && fail "$script doveva fermarsi (lock)"
  printf '%s\n' "$out"
  grep -q 'già in corso un aggiornamento o un rollback' <<<"$out" || fail "$script: messaggio del lock"
done
sudo pkill -f '^sleep 60$' || true
wait "$holder" || true
sudo flock -n "$lock" true || fail "lock non liberato"
[ "$(readlink -f /opt/spuntino/current)" = "/opt/spuntino/releases/$version" ] || fail "release cambiata con il lock occupato"

step "Configurazione sbagliata: il servizio si ferma con 78 e non riparte in ciclo"
sudo mkdir -p /etc/systemd/system/spuntino.service.d
# Node's --env-file does not replace variables that are already set.
printf '[Service]\nEnvironment=APP_BASE_URL=non-un-url\n' | sudo tee /etc/systemd/system/spuntino.service.d/ci.conf >/dev/null
sudo systemctl daemon-reload
sudo systemctl restart spuntino || true
for _ in $(seq 1 30); do
  [ "$(systemctl is-failed spuntino)" = failed ] && break
  sleep 1
done
sleep 7 # longer than RestartSec
[ "$(systemctl is-failed spuntino)" = failed ] || fail "con la configurazione sbagliata il servizio doveva restare fermo"
[ "$(systemctl show -p ExecMainStatus --value spuntino)" = 78 ] || fail "codice di uscita diverso da 78"
[ "$(systemctl show -p NRestarts --value spuntino)" = 0 ] || fail "il servizio è stato riavviato"
sudo rm -rf /etc/systemd/system/spuntino.service.d
sudo systemctl daemon-reload
sudo systemctl restart spuntino
for _ in $(seq 1 60); do
  https "https://$DOMAIN/readyz" >/dev/null 2>&1 && break
  sleep 1
done
https "https://$DOMAIN/readyz" >/dev/null || fail "readyz dopo la configurazione corretta"

step "Rollback automatico: la nuova release applica la migrazione e poi non parte"
make_release 99.0.2 'CREATE TABLE "ci_broken_probe" ("id" integer);' broken
if sudo /opt/spuntino/current/deploy/update.sh --file "$work/spuntino-v99.0.2-linux-x64.tar.gz" --sums "$work/SHA256SUMS-99.0.2"; then
  fail "update.sh doveva fallire"
fi
[ "$(readlink -f /opt/spuntino/current)" = "/opt/spuntino/releases/$version" ] || fail "non è tornato alla release precedente"
[ "$(psql_app "select to_regclass('public.ci_broken_probe') is null")" = t ] || fail "database non ripristinato"
https "https://$DOMAIN/readyz" >/dev/null || fail "readyz dopo il rollback automatico"

# expect_previous <version> <variant> <migration sql>: that update fails and leaves the previous release running.
expect_previous() {
  make_release "$1" "$3" "$2"
  if sudo /opt/spuntino/current/deploy/update.sh --file "$work/spuntino-v$1-linux-x64.tar.gz" --sums "$work/SHA256SUMS-$1"; then
    fail "update.sh doveva fallire ($2)"
  fi
  [ "$(readlink -f /opt/spuntino/current)" = "/opt/spuntino/releases/$version" ] || fail "release attiva ($2)"
  [ "$(systemctl is-active spuntino)" = active ] || fail "servizio fermo ($2)"
  https "https://$DOMAIN/readyz" >/dev/null || fail "readyz ($2)"
}

step "Errore dopo l'arresto e prima del cambio di release: il servizio riparte con la precedente"
expect_previous 99.0.4 no-cli 'CREATE TABLE "ci_nocli_probe" ("id" integer);'
! grep -q 'ci-marker' /etc/systemd/system/spuntino.service || fail "unit della nuova release rimasta"

step "\"systemctl start\" della nuova release fallisce: ritorno automatico"
expect_previous 99.0.5 no-start 'CREATE TABLE "ci_nostart_probe" ("id" integer);'
! grep -q '^ExecStartPre=/bin/false' /etc/systemd/system/spuntino.service || fail "unit della nuova release rimasta"

step "Checksum errato: rifiutato prima di toccare qualcosa"
echo "0000000000000000000000000000000000000000000000000000000000000000  spuntino-v99.0.1-linux-x64.tar.gz" >"$work/bad-sums"
out="$(sudo /opt/spuntino/current/deploy/update.sh --file "$work/spuntino-v99.0.1-linux-x64.tar.gz" --sums "$work/bad-sums" 2>&1)" &&
  fail "update.sh doveva rifiutare il checksum"
printf '%s\n' "$out"
grep -q 'checksum errato' <<<"$out" || fail "messaggio del checksum errato"
[ "$(readlink -f /opt/spuntino/current)" = "/opt/spuntino/releases/$version" ] || fail "release cambiata con checksum errato"

step "Versione più vecchia: rifiutata senza --allow-downgrade"
make_release 0.0.1 'CREATE TABLE "ci_old_probe" ("id" integer);'
old=(--file "$work/spuntino-v0.0.1-linux-x64.tar.gz" --sums "$work/SHA256SUMS-0.0.1")
for args in file name; do
  if [ "$args" = file ]; then
    out="$(sudo /opt/spuntino/current/deploy/update.sh "${old[@]}" 2>&1)" && fail "update.sh doveva rifiutare la versione vecchia"
  else
    out="$(sudo /opt/spuntino/current/deploy/update.sh v0.0.1 2>&1)" && fail "update.sh doveva rifiutare la versione vecchia"
  fi
  printf '%s\n' "$out"
  grep -q -- '--allow-downgrade' <<<"$out" || fail "messaggio della versione vecchia ($args)"
done
[ "$(readlink -f /opt/spuntino/current)" = "/opt/spuntino/releases/$version" ] || fail "release cambiata dalla versione vecchia"
[ ! -e /opt/spuntino/releases/v0.0.1 ] || fail "release rifiutata rimasta installata"

step "Aggiornamento dal pannello: la richiesta parte dalla sandbox del servizio, root aggiorna"
make_release 99.0.3 'CREATE TABLE "ci_panel_probe" ("id" integer);'
# Only a root-owned drop-in can point the updater at a local archive (in production it takes the latest release).
sudo mkdir -p /etc/systemd/system/spuntino-update.service.d
printf '[Service]\nEnvironment="SPUNTINO_UPDATE_ARGS=--file %s --sums %s"\n' \
  "$work/spuntino-v99.0.3-linux-x64.tar.gz" "$work/SHA256SUMS-99.0.3" |
  sudo tee /etc/systemd/system/spuntino-update.service.d/ci.conf >/dev/null
{
  sed -e 's/^Type=simple/Type=oneshot/' -e '/^Restart/d' -e '/^ExecStart=/d' -e '/^\[Install\]/,$d' \
    /etc/systemd/system/spuntino.service
  # What the app writes; the content must be ignored by root.
  echo "ExecStart=/bin/sh -c 'echo \"v9.9.9 --file /tmp/evil\" > /var/lib/spuntino/update/request'"
} | sudo tee /etc/systemd/system/spuntino-request-test.service >/dev/null
sudo systemctl daemon-reload
sudo systemctl start spuntino-request-test || fail "la sandbox del servizio non può scrivere la richiesta"
for _ in $(seq 1 240); do
  sudo grep -q '"finishedAt":"2' /var/lib/spuntino-update/status.json 2>/dev/null && break
  sleep 1
done
sudo cat /var/lib/spuntino-update/status.json
sudo journalctl -u spuntino-update --no-pager | tail -n 20
sudo grep -q '"state":"succeeded","from":"'"$version"'","to":"v99.0.3"' /var/lib/spuntino-update/status.json ||
  fail "stato dell'aggiornamento dal pannello"
[ "$(readlink -f /opt/spuntino/current)" = /opt/spuntino/releases/v99.0.3 ] || fail "release dopo l'aggiornamento dal pannello"
[ ! -e /var/lib/spuntino/update/request ] || fail "la richiesta non è stata rimossa"
sudo grep -q 'è attivo' /var/lib/spuntino-update/last.log || fail "registro dell'aggiornamento"
[ "$(sudo stat -c '%U:%G %a' /var/lib/spuntino-update/status.json)" = "root:spuntino 640" ] || fail "permessi dello stato"
# The app (service user) can read the outcome.
sudo -u spuntino cat /var/lib/spuntino-update/status.json >/dev/null || fail "lo stato non è leggibile dal servizio"
https "https://$DOMAIN/readyz" >/dev/null || fail "readyz dopo l'aggiornamento dal pannello"
sudo rm -rf /etc/systemd/system/spuntino-update.service.d /etc/systemd/system/spuntino-request-test.service
sudo systemctl daemon-reload

step "Aggiornamento dal pannello spento dall'admin, anche dopo update.sh"
same=(--file "$work/spuntino-v99.0.3-linux-x64.tar.gz" --sums "$work/SHA256SUMS-99.0.3")
sudo touch /etc/spuntino/no-panel-update
sudo /opt/spuntino/current/deploy/update.sh "${same[@]}"
[ ! -e /etc/systemd/system/spuntino-update.path ] || fail "unità ancora installata con no-panel-update"
[ ! -e /var/lib/spuntino-update/runner ] || fail "marcatore ancora presente con no-panel-update"
sudo rm /etc/spuntino/no-panel-update
sudo /opt/spuntino/current/deploy/update.sh "${same[@]}"
[ "$(systemctl is-enabled spuntino-update.path)" = enabled ] || fail "spuntino-update.path non riattivato"
[ "$(sudo cat /var/lib/spuntino-update/runner)" = v99.0.3 ] || fail "marcatore non ripristinato"

step "Un link al posto della cartella delle richieste: root non consegna cartelle al servizio"
sudo install -d -o root -g root -m 0755 /var/lib/ci-victim
sudo rm -rf /var/lib/spuntino/update
sudo -u spuntino ln -s /var/lib/ci-victim /var/lib/spuntino/update
sudo /opt/spuntino/current/deploy/update.sh "${same[@]}"
[ "$(stat -c '%U:%G %a' /var/lib/ci-victim)" = "root:root 755" ] || fail "la cartella di root è passata al servizio"
sudo test ! -L /var/lib/spuntino/update || fail "il link è rimasto"
[ "$(sudo stat -c '%U:%G %a' /var/lib/spuntino/update)" = "spuntino:spuntino 750" ] || fail "cartella delle richieste"
sudo rmdir /var/lib/ci-victim

step "Server senza rclone (aggiornato da una release precedente): il servizio lo installa da sé"
sudo apt-get remove -y -qq rclone >/dev/null
sudo systemctl restart spuntino || fail "riavvio senza rclone"
# The service must not wait for the installation.
for _ in $(seq 1 60); do
  https "https://$DOMAIN/readyz" >/dev/null 2>&1 && break
  sleep 1
done
https "https://$DOMAIN/readyz" >/dev/null || fail "readyz mentre si installa rclone"
for _ in $(seq 1 180); do
  command -v rclone >/dev/null 2>&1 && break
  sleep 1
done
command -v rclone >/dev/null 2>&1 || {
  sudo journalctl -u spuntino-packages --no-pager >&2 || true
  fail "rclone non installato dal servizio"
}

step "Tutto a posto"
