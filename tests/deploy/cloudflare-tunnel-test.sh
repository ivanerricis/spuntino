#!/usr/bin/env bash
# Test of deploy/cloudflare-tunnel.sh with a fake cloudflared (no Cloudflare account, no root, no services):
# tunnel and DNS record created, config and credentials in place, authorisation removed, safe re-runs.
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")/../.."

t="$(mktemp -d)"
trap 'rm -rf "$t"' EXIT
mkdir -p "$t/bin" "$t/root" "$t/cf"
log="$t/calls.log"
: >"$log"

# Fake cloudflared: keeps its tunnels in $t/cf, writes into $HOME/.cloudflared like the real one.
cat >"$t/bin/cloudflared" <<'EOF'
#!/usr/bin/env bash
state="$FAKE_CF_STATE"
echo "cloudflared $* (HOME=$HOME)" >>"$FAKE_LOG"
[ "$1" = --config ] && shift 2
case "$1 $2" in
  "tunnel login") echo "Please open the following URL: https://dash.cloudflare.com/argotunnel?fake"; echo cert >"$HOME/.cloudflared/cert.pem" ;;
  "tunnel list") echo "ID NAME CREATED CONNECTIONS"; cat "$state/tunnels" 2>/dev/null || true ;;
  "tunnel create")
    id=8d3c2f1e-1111-4222-8333-0123456789ab
    echo "$id $3 2026-12-16 -" >>"$state/tunnels"
    echo "{\"TunnelID\":\"$id\"}" >"$HOME/.cloudflared/$id.json" ;;
  "tunnel route") [ -f "$state/dns-fails" ] && { echo "record already exists" >&2; exit 1; }; echo "$5" >>"$state/dns" ;;
  "service install") touch "$FAKE_UNIT" ;;
  *) echo "comando inatteso: $*" >&2; exit 2 ;;
esac
EOF
# shellcheck disable=SC2016 # expanded by the fake command, not here
printf '#!/usr/bin/env bash\necho "curl $*" >>"$FAKE_LOG"\n' >"$t/bin/curl"
# Fake systemctl with a state: a service is active after a restart, unless the restart is made to fail.
cat >"$t/bin/systemctl" <<'EOF'
#!/usr/bin/env bash
echo "systemctl $*" >>"$FAKE_LOG"
case "$1" in
  is-active) [ -f "$FAKE_CF_STATE/active" ] ;;
  restart) [ ! -f "$FAKE_CF_STATE/restart-fails" ] && touch "$FAKE_CF_STATE/active" ;;
esac
EOF
# Not root here: the chown of place_release does nothing.
printf '#!/usr/bin/env bash\nexit 0\n' >"$t/bin/chown"
chmod +x "$t/bin/"*

export PATH="$t/bin:$PATH" FAKE_LOG="$log" FAKE_CF_STATE="$t/cf" FAKE_UNIT="$t/cloudflared.service"
export CF_ROOT_HOME="$t/root" CF_ETC="$t/etc" CF_UNIT="$t/cloudflared.service"
fail() {
  echo "FALLITO: $*" >&2
  cat "$log" >&2
  exit 1
}
run() { bash -c '. deploy/lib.sh; . deploy/cloudflare-tunnel.sh; setup_cloudflare_tunnel "$@"' _ "$@"; }
id=8d3c2f1e-1111-4222-8333-0123456789ab

echo "### Il primo record DNS non si crea (record già presente): errore chiaro"
touch "$t/cf/dns-fails"
out="$(run spuntino.example.org 3000 2>&1)" && fail "doveva fermarsi"
grep -q 'cancellalo nel pannello DNS' <<<"$out" || fail "messaggio del record DNS: $out"
[ ! -f "$t/etc/config.yml" ] || fail "config scritto senza record DNS"

echo "### Seconda esecuzione: riusa il tunnel già creato e completa"
rm "$t/cf/dns-fails"
run spuntino.example.org 3000 >"$t/out.txt" 2>&1 || fail "installazione del tunnel: $(cat "$t/out.txt")"
[ "$(grep -c 'tunnel create' "$log")" = 1 ] || fail "il tunnel doveva essere creato una volta sola"
[ "$(grep -c 'tunnel login' "$log")" = 1 ] || fail "l'accesso doveva essere chiesto una volta sola"
grep -q "tunnel create spuntino-spuntino-example-org (HOME=$t/root)" "$log" || fail "nome del tunnel o HOME"
grep -qx spuntino.example.org "$t/cf/dns" || fail "record DNS non creato"
grep -q "^tunnel: $id$" "$t/etc/config.yml" || fail "id nel config"
grep -q "^credentials-file: $t/etc/$id.json$" "$t/etc/config.yml" || fail "credenziali nel config"
grep -q '^  - hostname: spuntino.example.org$' "$t/etc/config.yml" || fail "hostname nel config"
grep -q '^    service: http://127.0.0.1:3000$' "$t/etc/config.yml" || fail "servizio nel config"
[ "$(stat -c %a "$t/etc/$id.json")" = 600 ] || fail "permessi delle credenziali"
[ ! -e "$t/root/.cloudflared/cert.pem" ] || fail "l'autorizzazione dell'account deve essere cancellata"
[ ! -e "$t/root/.cloudflared/$id.json" ] || fail "copia delle credenziali rimasta in $t/root/.cloudflared"
grep -q "cloudflared --config $t/etc/config.yml service install" "$log" || fail "servizio non installato"
grep -q 'systemctl restart cloudflared' "$log" || fail "servizio non avviato"
grep -q 'curl -fsS -o /dev/null https://spuntino.example.org/readyz' "$log" || fail "controllo finale"

echo "### Rieseguire install.sh non tocca un tunnel già configurato"
before="$(wc -l <"$log")"
run spuntino.example.org 3000 >/dev/null 2>&1 || fail "terza esecuzione"
[ "$(sed -n "$((before + 1)),\$p" "$log" | grep -cE "^cloudflared|systemctl restart")" = 0 ] || fail "cloudflared richiamato"

# calls <from line> <pattern>: how many of the calls logged after that line match.
calls() { sed -n "$(($1 + 1)),\$p" "$log" | grep -c "$2" || true; }

echo "### Il servizio non parte: rilanciando si riprende da lì, senza rifare accesso, tunnel e DNS"
rm -f "${t:?}/cf/active" "${t:?}/cloudflared.service" "${t:?}/cf/tunnels" "${t:?}/cf/dns" "${t:?}/etc/config.yml"
touch "$t/cf/restart-fails"
out="$(run spuntino.example.org 3000 2>&1)" && fail "doveva fermarsi"
grep -q 'cloudflared non parte' <<<"$out" || fail "messaggio del servizio: $out"
[ -f "$t/root/.cloudflared/cert.pem" ] || fail "autorizzazione attesa prima della ripresa"
rm "${t:?}/cf/restart-fails" "${t:?}/cloudflared.service"
before="$(wc -l <"$log")"
run spuntino.example.org 3000 >"$t/out.txt" 2>&1 || fail "ripresa: $(cat "$t/out.txt")"
grep -q 'riprendo da dove si era fermato' "$t/out.txt" || fail "messaggio della ripresa: $(cat "$t/out.txt")"
[ "$(calls "$before" 'tunnel ')" = 0 ] || fail "accesso, tunnel o DNS rifatti"
[ "$(calls "$before" 'service install')" = 1 ] || fail "servizio non installato alla ripresa"
[ -f "$t/cf/active" ] || fail "servizio non avviato"
[ ! -e "$t/root/.cloudflared/cert.pem" ] || fail "autorizzazione rimasta dopo la ripresa"
[ ! -e "$t/root/.cloudflared/$id.json" ] || fail "credenziali rimaste dopo la ripresa"

echo "### Ripresa quando le copie in /root sono già state tolte: un cert.pem rifatto da te resta"
rm "${t:?}/cf/active"
echo "tuo" >"$t/root/.cloudflared/cert.pem"
run spuntino.example.org 3000 >"$t/out.txt" 2>&1 || fail "ripresa senza copie: $(cat "$t/out.txt")"
[ -f "$t/root/.cloudflared/cert.pem" ] || fail "cancellata un'autorizzazione che non era dello script"
rm "${t:?}/root/.cloudflared/cert.pem"

echo "### Tunnel già attivo ma autorizzazione rimasta (interrotto subito dopo l'avvio): viene tolta"
echo cert >"$t/root/.cloudflared/cert.pem"
cp "$t/etc/$id.json" "$t/root/.cloudflared/$id.json"
before="$(wc -l <"$log")"
run spuntino.example.org 3000 >"$t/out.txt" 2>&1 || fail "tunnel attivo: $(cat "$t/out.txt")"
[ "$(calls "$before" 'restart')" = 0 ] || fail "servizio riavviato"
[ ! -e "$t/root/.cloudflared/cert.pem" ] || fail "autorizzazione rimasta con il tunnel attivo"
[ ! -e "$t/root/.cloudflared/$id.json" ] || fail "credenziali rimaste con il tunnel attivo"

echo "### Un config.yml scritto a mano, o per un altro dominio, non si tocca"
rm "${t:?}/cf/active"
cp "$t/etc/config.yml" "$t/ours.yml"
for other in 'tunnel: altro' "$(sed 's/spuntino\.example\.org/altro.example.org/' "$t/ours.yml")"; do
  printf '%s\n' "$other" >"$t/etc/config.yml"
  cp "$t/etc/config.yml" "$t/theirs.yml"
  before="$(wc -l <"$log")"
  run spuntino.example.org 3000 >"$t/out.txt" 2>&1 || fail "config di altri: $(cat "$t/out.txt")"
  cmp -s "$t/theirs.yml" "$t/etc/config.yml" || fail "config di altri modificato"
  [ "$(calls "$before" .)" = 0 ] || fail "con un config di altri non si deve fare nulla"
done

echo "### Config nostro ma senza le credenziali del tunnel: errore chiaro"
cp "$t/ours.yml" "$t/etc/config.yml"
rm "${t:?}/etc/$id.json"
out="$(run spuntino.example.org 3000 2>&1)" && fail "doveva fermarsi"
grep -q "manca $t/etc/$id.json" <<<"$out" || fail "messaggio delle credenziali: $out"

echo "### Copia della release interrotta (install.sh): la cartella incompleta viene rifatta"
mkdir -p "$t/src/dist" "$t/opt/releases/v1.0.0" "$t/opt/.copy-v1.0.0"
echo 1.0.0 >"$t/src/VERSION"
echo code >"$t/src/dist/main.js"
cp "$t/src/VERSION" "$t/opt/releases/v1.0.0/"
place() {
  bash -c '. deploy/lib.sh; APP_ROOT="$1" RELEASES="$1/releases" CURRENT="$1/current"; place_release "$2" v1.0.0' \
    _ "$t/opt" "$1" 2>&1
}
rm -f "${t:?}/cf/active"
out="$(place "$t/src")" || fail "copia: $out"
grep -q 'incompleta' <<<"$out" || fail "messaggio della release incompleta: $out"
diff -r "$t/src" "$t/opt/releases/v1.0.0" >/dev/null || fail "release non completata"
[ ! -e "$t/opt/.copy-v1.0.0" ] || fail "resti della copia"
chmod o+w "$t/opt/releases/v1.0.0/VERSION"
out="$(place "$t/src")" || fail "seconda copia: $out"
[ -z "$out" ] || fail "una release completa non va rifatta: $out"
[ "$(stat -c %a "$t/opt/releases/v1.0.0/VERSION")" = 644 ] || fail "permessi non sistemati"
rm -rf "${t:?}/opt/releases/v1.0.0"
out="$(place "$t/src")" || fail "prima copia: $out"
diff -r "$t/src" "$t/opt/releases/v1.0.0" >/dev/null || fail "release non copiata"

echo "### install.sh lanciato dalla release installata, o su quella in uso: non la tocca"
out="$(place "$t/opt/releases/v1.0.0")" || fail "stessa cartella: $out"
[ -f "$t/opt/releases/v1.0.0/dist/main.js" ] || fail "release cancellata"
ln -s releases/v1.0.0 "$t/opt/current"
echo other >"$t/src/dist/main.js"
touch "$t/cf/active"
out="$(place "$t/src")" || fail "release in uso: $out"
grep -q 'è in uso' <<<"$out" || fail "messaggio della release in uso: $out"
grep -qx code "$t/opt/releases/v1.0.0/dist/main.js" || fail "release in uso sostituita"

echo "### Tunnel con lo stesso nome ma senza credenziali qui: errore chiaro"
rm -rf "${t:?}/etc"
rm -f "${t:?}/root/.cloudflared/cert.pem"
out="$(run spuntino.example.org 3000 2>&1)" && fail "doveva fermarsi"
grep -q 'esiste già il tunnel spuntino-spuntino-example-org' <<<"$out" || fail "messaggio del tunnel esistente: $out"

echo "### Caddy davanti a TRUST_PROXY=cloudflare: rifiutato (install.sh)"
check() { bash -c '. deploy/lib.sh; ENV_FILE="$1"; check_proxy_trust "$2" "$3"' _ "$@" 2>&1; }
out="$(check "$t/missing.env" caddy 1)" && fail "--cloudflare con caddy accettato"
grep -q 'non si possono usare insieme' <<<"$out" || fail "messaggio delle opzioni: $out"
echo 'TRUST_PROXY=cloudflare' >"$t/app.env"
out="$(check "$t/app.env" caddy 0)" && fail "app.env con cloudflare accettato con caddy"
grep -q 'ha TRUST_PROXY=cloudflare' <<<"$out" || fail "messaggio di app.env: $out"
check "$t/app.env" none 1 >/dev/null || fail "tunnel senza Caddy rifiutato"
echo 'TRUST_PROXY=loopback' >"$t/app.env"
check "$t/app.env" caddy 0 >/dev/null || fail "Caddy con loopback rifiutato"
check "$t/missing.env" caddy 0 >/dev/null || fail "prima installazione con Caddy rifiutata"
echo "Tutto a posto"
