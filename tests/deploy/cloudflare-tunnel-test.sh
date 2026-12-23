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
for cmd in systemctl curl; do
  # shellcheck disable=SC2016 # expanded by the fake command, not here
  printf '#!/usr/bin/env bash\necho "%s $*" >>"$FAKE_LOG"\n' "$cmd" >"$t/bin/$cmd"
done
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
[ "$(sed -n "$((before + 1)),\$p" "$log" | grep -c cloudflared)" = 0 ] || fail "cloudflared richiamato"

echo "### Tunnel con lo stesso nome ma senza credenziali qui: errore chiaro"
rm -rf "${t:?}/etc"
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
