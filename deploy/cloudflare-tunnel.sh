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

# setup_cloudflare_tunnel <domain> <local port>
setup_cloudflare_tunnel() {
  local domain="$1" port="$2" name id before cred
  if [ -f "$CF_ETC/config.yml" ]; then
    say "$CF_ETC/config.yml esiste già: lascio il tunnel com'è"
    return 0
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
  cat >"$CF_ETC/config.yml" <<EOF
# Scritto da install.sh --cloudflare-tunnel (vedi https://ivanerricis.github.io/spuntino/install/reach).
tunnel: $id
credentials-file: $CF_ETC/$id.json
ingress:
  - hostname: $domain
    service: http://127.0.0.1:$port
  - service: http_status:404
EOF
  chmod 0644 "$CF_ETC/config.yml"

  say "Avvio il tunnel come servizio"
  if [ ! -f "$CF_UNIT" ]; then
    cf --config "$CF_ETC/config.yml" service install >/dev/null || die "installazione del servizio cloudflared non riuscita"
  fi
  systemctl daemon-reload
  systemctl enable cloudflared >/dev/null 2>&1 || true
  systemctl restart cloudflared || die "cloudflared non parte: sudo journalctl -u cloudflared -n 30"

  # The authorisation can create tunnels and DNS records on the whole domain: it is not left on the server.
  rm -f "$CF_HOME/cert.pem" "$CF_HOME/$id.json"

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
