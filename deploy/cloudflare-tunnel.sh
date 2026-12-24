# shellcheck shell=bash
# Cloudflare Tunnel for install.sh --cloudflare-tunnel: installs cloudflared, has you authorise the domain in
# the browser, creates the tunnel and its DNS record (a CNAME to the tunnel), and runs it as a service.
# No API token: the authorisation (cert.pem) is used only here and then deleted; the running tunnel needs
# only its own credentials file. Uses say/warn/die from lib.sh. The paths can be changed for the tests.

CF_ROOT_HOME="${CF_ROOT_HOME:-/root}"
CF_HOME="$CF_ROOT_HOME/.cloudflared"
CF_ETC="${CF_ETC:-/etc/cloudflared}"
CF_UNIT="${CF_UNIT:-/etc/systemd/system/cloudflared.service}"

# cloudflared keeps cert.pem and new credentials in $HOME/.cloudflared: under sudo, HOME may be yours.
cf() { HOME="$CF_ROOT_HOME" cloudflared "$@"; }

install_cloudflared() {
  command -v cloudflared >/dev/null 2>&1 && return 0
  say "Installo cloudflared dal repository di Cloudflare"
  install -d -m 0755 /usr/share/keyrings
  curl -fsSL https://pkg.cloudflare.com/cloudflare-main.gpg -o /usr/share/keyrings/cloudflare-main.gpg
  echo 'deb [signed-by=/usr/share/keyrings/cloudflare-main.gpg] https://pkg.cloudflare.com/cloudflared any main' \
    >/etc/apt/sources.list.d/cloudflared.list
  apt-get update -qq
  apt-get install -y -qq cloudflared >/dev/null
}

# Written by this script for this domain: anything else is the admin's and is never touched.
own_config() {
  grep -q '^# Scritto da install\.sh --cloudflare-tunnel' "$CF_ETC/config.yml" &&
    grep -qxF "  - hostname: $1" "$CF_ETC/config.yml"
}

# The authorisation can create tunnels and DNS records on the whole domain: it is not left on the server.
# A copy of the tunnel's credentials still there shows that this setup made the authorisation too.
forget_authorisation() {
  [ -n "$1" ] && [ -f "$CF_HOME/$1.json" ] || return 0
  rm -f "${CF_HOME:?}/cert.pem" "${CF_HOME:?}/${1:?}.json"
}

# start_tunnel <domain> <tunnel id>: the service, then the end of the setup. Safe to run again.
start_tunnel() {
  local domain="$1" id="$2"
  say "Avvio il tunnel come servizio"
  if [ ! -f "$CF_UNIT" ]; then
    cf --config "$CF_ETC/config.yml" service install >/dev/null || die "installazione del servizio cloudflared non riuscita"
  fi
  systemctl daemon-reload
  systemctl enable cloudflared >/dev/null 2>&1 || true
  systemctl restart cloudflared || die "cloudflared non parte: sudo journalctl -u cloudflared -n 30"

  forget_authorisation "$id"

  say "Controllo https://$domain tramite Cloudflare"
  local _
  for _ in $(seq 1 30); do
    if curl -fsS -o /dev/null "https://$domain/readyz" 2>/dev/null; then
      say "Spuntino risponde su https://$domain"
      return 0
    fi
    sleep 2
  done
  warn "https://$domain non risponde ancora: il DNS può metterci qualche minuto. Controlla con sudo journalctl -u cloudflared"
}

# setup_cloudflare_tunnel <domain> <local port>
setup_cloudflare_tunnel() {
  local domain="$1" port="$2" name id before cred
  if [ -f "$CF_ETC/config.yml" ]; then
    if ! own_config "$domain"; then
      say "$CF_ETC/config.yml esiste già e non è quello di Spuntino per $domain: lascio il tunnel com'è"
      return 0
    fi
    # The configuration is written after the tunnel and its DNS record: only the service is left to do.
    id="$(sed -n 's/^tunnel: //p' "$CF_ETC/config.yml" | head -n 1)"
    [[ "$id" =~ ^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$ ]] ||
      die "id del tunnel inatteso in $CF_ETC/config.yml: $id"
    if systemctl is-active --quiet cloudflared; then
      say "Il tunnel è già attivo: lo lascio com'è"
      # A run stopped right after starting the service left the authorisation behind.
      forget_authorisation "$id"
      return 0
    fi
    [ -f "$CF_ETC/$id.json" ] ||
      die "manca $CF_ETC/$id.json, le credenziali del tunnel: elimina il tunnel dal pannello Zero Trust (Reti → Tunnel) e $CF_ETC/config.yml, poi rilancia install.sh"
    say "Il tunnel è configurato ma non è attivo: riprendo da dove si era fermato"
    install_cloudflared
    start_tunnel "$domain" "$id"
    return
  fi
  install_cloudflared
  # One tunnel per domain, so a second installation on the same account gets its own.
  name="spuntino-${domain//./-}"
  install -d -m 0700 "$CF_HOME"

  if [ ! -f "$CF_HOME/cert.pem" ]; then
    say "Autorizza Spuntino sul tuo account Cloudflare"
    echo "  Apri nel browser il link qui sotto, accedi a Cloudflare e scegli il dominio di $domain."
    echo "  Lo script va avanti da solo appena hai autorizzato."
    cf tunnel login || die "accesso a Cloudflare non riuscito"
    [ -f "$CF_HOME/cert.pem" ] || die "accesso a Cloudflare non completato: manca $CF_HOME/cert.pem"
  fi

  # A tunnel left by an earlier run that stopped halfway is reused, if its credentials are still here.
  id="$(cf tunnel list 2>/dev/null | awk -v n="$name" '$2 == n { print $1; exit }')"
  if [ -n "$id" ] && [ ! -f "$CF_HOME/$id.json" ]; then
    die "su Cloudflare esiste già il tunnel $name, ma le sue credenziali non sono su questo server: eliminalo dal pannello Zero Trust (Reti → Tunnel) e rilancia install.sh"
  fi
  if [ -z "$id" ]; then
    say "Creo il tunnel $name"
    before="$(find "$CF_HOME" -maxdepth 1 -name '*.json' | sort)"
    cf tunnel create "$name" >/dev/null || die "creazione del tunnel non riuscita"
    cred="$(comm -13 <(printf '%s\n' "$before") <(find "$CF_HOME" -maxdepth 1 -name '*.json' | sort) | head -n 1)"
    [ -n "$cred" ] || die "non trovo le credenziali del nuovo tunnel in $CF_HOME"
    id="$(basename "$cred" .json)"
  fi
  [[ "$id" =~ ^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$ ]] || die "id del tunnel inatteso: $id"

  say "Creo il record DNS di $domain verso il tunnel"
  cf tunnel route dns "$id" "$domain" ||
    die "record DNS non creato. Se $domain ha già un record A, AAAA o CNAME, cancellalo nel pannello DNS di Cloudflare e rilancia install.sh: il tunnel già creato viene riusato"

  install -d -m 0755 "$CF_ETC"
  install -m 0600 "$CF_HOME/$id.json" "$CF_ETC/$id.json"
  # Written aside and renamed: a config cut halfway would not be recognised as Spuntino's by the next run.
  cat >"$CF_ETC/config.yml.tmp" <<EOF
# Scritto da install.sh --cloudflare-tunnel (vedi https://ivanerricis.github.io/spuntino/install/reach).
tunnel: $id
credentials-file: $CF_ETC/$id.json
ingress:
  - hostname: $domain
    service: http://127.0.0.1:$port
  - service: http_status:404
EOF
  chmod 0644 "$CF_ETC/config.yml.tmp"
  mv -f "$CF_ETC/config.yml.tmp" "$CF_ETC/config.yml"

  start_tunnel "$domain" "$id"
}
