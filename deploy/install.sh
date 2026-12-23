#!/usr/bin/env bash
# Installs Spuntino on Debian 13 (also works on Ubuntu 24.04): PostgreSQL on the same machine,
# systemd service, CLI, and optionally Caddy (HTTPS), firewall, clock sync and automatic security updates.
#
#   sudo ./install.sh                                    asks for everything it needs (also how the app is reached)
#   sudo ./install.sh --domain spuntino.example.org --admin mario --yes
#
# Options:
#   --domain NAME        public name of the app (required; asked if missing)
#   --release FILE|vX    local archive or version to download (default: the release this script is in,
#                        otherwise the latest one on GitHub)
#   --sums FILE          SHA256SUMS for a local archive
#   --repo OWNER/NAME    GitHub repository of the releases (default ivanerricis/spuntino)
#   --proxy caddy|none   caddy (default with --yes) or none (Nginx, your own Caddy: see https://ivanerricis.github.io/spuntino/install/reach)
#   --tls auto|internal  certificate: auto = Let's Encrypt (default), internal = Caddy's own CA (LAN, tests)
#   --cloudflare         the app is reached through a Cloudflare Tunnel you set up yourself (TRUST_PROXY=cloudflare);
#                        never together with --proxy caddy
#   --cloudflare-tunnel  also set up that tunnel: installs cloudflared, asks you to authorise the domain in the
#                        browser, creates the tunnel, its DNS record and the service (implies --proxy none)
#   --firewall | --no-firewall    ufw: deny incoming, SSH from the LAN, 80/443 for Caddy (default: ask)
#   --ssh-from CIDR      networks allowed to SSH, comma separated (default: the network you are connected from)
#   --no-system-tweaks   skip clock sync and unattended-upgrades
#   --admin NAME         first administrator (default: admin)
#   --yes                do not ask: use the options given and the defaults
set -euo pipefail
here="$(dirname "$(readlink -f "$0")")"
# shellcheck source=deploy/lib.sh
. "$here/lib.sh"

domain="" release="" sums="" proxy="" tls=auto cloudflare=0 tunnel=0 firewall=ask ssh_from="" tweaks=1 admin=admin yes=0
while [ $# -gt 0 ]; do
  case "$1" in
    --domain) domain="${2:?}"; shift 2 ;;
    --release) release="${2:?}"; shift 2 ;;
    --sums) sums="${2:?}"; shift 2 ;;
    --repo) DEFAULT_REPO="${2:?}"; shift 2 ;;
    --proxy) proxy="${2:?}"; shift 2 ;;
    --tls) tls="${2:?}"; shift 2 ;;
    --cloudflare) cloudflare=1; shift ;;
    --cloudflare-tunnel) cloudflare=1 tunnel=1; shift ;;
    --firewall) firewall=yes; shift ;;
    --no-firewall) firewall=no; shift ;;
    --ssh-from) ssh_from="${2:?}"; shift 2 ;;
    --no-system-tweaks) tweaks=0; shift ;;
    --admin) admin="${2:?}"; shift 2 ;;
    --yes) yes=1; shift ;;
    -h | --help) awk 'NR > 1 && /^#/ { sub(/^# ?/, ""); print; next } NR > 1 { exit }' "$0"; exit 0 ;;
    *) die "opzione sconosciuta: $1 (vedi --help)" ;;
  esac
done

ask() { # ask <question> <default> -> answer on stdout
  local answer
  if [ "$yes" -eq 1 ] || [ ! -t 0 ]; then printf '%s' "$2"; return; fi
  read -r -p "$1 [$2]: " answer
  printf '%s' "${answer:-$2}"
}

# --- Checks -------------------------------------------------------------------------------------------
require_root
[ "$(uname -m)" = x86_64 ] || die "serve un sistema x86_64 (le release sono linux-x64)"
[ -d /run/systemd/system ] || die "serve systemd"
# shellcheck source=/dev/null
. /etc/os-release
case "${ID:-}" in
  debian | ubuntu) ;;
  *) warn "sistema non provato ($PRETTY_NAME): lo script è pensato per Debian 13" ;;
esac
# How the app is reached: asked when no option says it (Cloudflare is a choice, never a requirement).
if [ -z "$proxy" ] && [ "$cloudflare" -eq 0 ] && [ "$yes" -eq 0 ] && [ -t 0 ]; then
  echo "Come si raggiunge Spuntino da fuori?"
  echo "  1) Cloudflare Tunnel: nessuna porta da aprire; il dominio deve essere su Cloudflare."
  echo "     Lo script crea da solo tunnel e record DNS (ti chiede solo di autorizzare il dominio nel browser)."
  echo "  2) Caddy con le porte 80 e 443 aperte sul router (certificato Let's Encrypt)."
  echo "  3) Un proxy che configuri tu (Nginx, Caddy a mano, VPN): vedi https://ivanerricis.github.io/spuntino/install/reach"
  case "$(ask "Scelta" "2")" in
    1) cloudflare=1 tunnel=1 ;;
    2) proxy=caddy ;;
    3) proxy=none ;;
    *) die "scelta non valida" ;;
  esac
fi
# Behind Cloudflare the tunnel talks to the app directly: no Caddy unless asked for explicitly.
if [ -z "$proxy" ]; then
  if [ "$cloudflare" -eq 1 ]; then proxy=none; else proxy=caddy; fi
fi
[ "$tunnel" -eq 1 ] && proxy=none
[[ "$proxy" =~ ^(caddy|none)$ ]] || die "--proxy deve essere caddy o none"
# Before anything is installed; an existing app.env is never rewritten, so it counts too.
check_proxy_trust "$proxy" "$cloudflare"
[[ "$tls" =~ ^(auto|internal)$ ]] || die "--tls deve essere auto o internal"
[[ "$admin" =~ ^[a-z0-9._-]{3,32}$ ]] || die "nome admin non valido: 3-32 caratteri tra a-z, 0-9, punto, trattino e underscore"

[ -n "$domain" ] || domain="$(ask "Nome di dominio dell'app (es. spuntino.esempio.it)" "")"
[ -n "$domain" ] || die "serve il nome di dominio (--domain)"
domain="${domain#https://}"
domain="${domain%%/*}"
[[ "$domain" =~ ^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$ ]] || die "nome di dominio non valido: $domain"

if [ "$firewall" = ask ]; then
  incoming="solo SSH dalla LAN e HTTPS"
  [ "$proxy" = caddy ] || incoming="solo SSH dalla LAN"
  case "$(ask "Configurare il firewall ufw (in ingresso $incoming)? s/n" "s")" in
    s | S | si | sì | y | yes) firewall=yes ;;
    *) firewall=no ;;
  esac
fi

# Ports SSH really listens on: the daemon's configuration, the systemd socket (Ubuntu) and this very connection.
ssh_ports() {
  {
    sshd -T 2>/dev/null | awk '$1 == "port" { print $2 }'
    systemctl show ssh.socket -p Listen --value 2>/dev/null | grep -oE ':[0-9]+ ' | tr -d ': '
    awk '{ print $3 }' <<<"${SSH_CLIENT:-}"
  } | grep -xE '[0-9]{1,5}' | sort -nu || true
}

# SSH allowed from: the address you are connected from (always), plus its /24 unless told otherwise.
ssh_client="${SSH_CLIENT:-}"
ssh_client="${ssh_client%% *}"
if [ "$firewall" = yes ] && [ -z "$ssh_from" ]; then
  if [[ "$ssh_client" =~ ^([0-9]+\.[0-9]+\.[0-9]+)\.[0-9]+$ ]]; then
    ssh_from="$(ask "Reti da cui consentire SSH" "${BASH_REMATCH[1]}.0/24")"
  elif [ "$yes" -eq 1 ] || [ ! -t 0 ]; then
    die "--firewall senza --ssh-from e senza una connessione SSH da cui ricavare la rete: rischieresti di restare chiuso fuori"
  else
    ssh_from="$(ask "Reti da cui consentire SSH (es. 192.168.1.0/24)" "")"
    [ -n "$ssh_from" ] || die "serve almeno una rete per SSH"
  fi
fi

# --- Packages -----------------------------------------------------------------------------------------
say "Installo i pacchetti di sistema"
export DEBIAN_FRONTEND=noninteractive
packages=(postgresql postgresql-client age tar smbclient rclone curl ca-certificates)
[ "$proxy" = caddy ] && packages+=(caddy)
[ "$firewall" = yes ] && packages+=(ufw)
[ "$tweaks" -eq 1 ] && packages+=(unattended-upgrades)
if [ "$tweaks" -eq 1 ] && ! dpkg -s chrony >/dev/null 2>&1 && ! dpkg -s ntpsec >/dev/null 2>&1; then
  packages+=(systemd-timesyncd)
fi
apt-get update -qq
apt-get install -y -qq "${packages[@]}" >/dev/null

# --- Service user and folders ------------------------------------------------------------------------
if ! id "$SERVICE_USER" >/dev/null 2>&1; then
  say "Creo l'utente di sistema $SERVICE_USER"
  useradd --system --home-dir /var/lib/spuntino --no-create-home --shell /usr/sbin/nologin "$SERVICE_USER"
fi
install -d -m 0755 "$APP_ROOT" "$RELEASES"
# Both parents are root's. Inside /var/lib/spuntino the service user decides what each name is (see make_user_dir).
install -d -m 0750 -o "$SERVICE_USER" -g "$SERVICE_USER" /var/lib/spuntino /var/backups/spuntino
make_user_dir /var/lib/spuntino/uploads
install -d -m 0750 -o root -g "$SERVICE_USER" /etc/spuntino

# --- Database (local socket, peer authentication: no password anywhere) ------------------------------
say "Preparo PostgreSQL"
systemctl enable --now postgresql >/dev/null
for _ in $(seq 1 30); do runuser -u postgres -- pg_isready -q && break; sleep 1; done
if [ "$(runuser -u postgres -- psql -tAc "select 1 from pg_roles where rolname = '$SERVICE_USER'")" != 1 ]; then
  runuser -u postgres -- psql -q -c "create role $SERVICE_USER login"
fi
if [ "$(runuser -u postgres -- psql -tAc "select 1 from pg_database where datname = 'spuntino'")" != 1 ]; then
  runuser -u postgres -- createdb -O "$SERVICE_USER" spuntino
fi

# --- Release ------------------------------------------------------------------------------------------
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
if [ -z "$release" ] && [ -f "$here/../VERSION" ]; then
  # Started from an extracted release (the usual first install): install exactly that one.
  version="v$(cat "$here/../VERSION")"
  valid_version "$version" || die "versione non valida: $version"
  if [ ! -d "$RELEASES/$version" ]; then
    cp -a "$(readlink -f "$here/..")" "$RELEASES/$version"
    chown -R root:root "$RELEASES/$version"
    chmod -R go-w "$RELEASES/$version"
  fi
elif [ -n "$release" ] && [ -f "$release" ]; then
  if [ -n "$sums" ]; then verify_archive "$release" "$sums"; else warn "nessun SHA256SUMS: checksum non verificato"; fi
  archive="$release"
else
  [ -n "$release" ] || release="$(latest_version)"
  valid_version "$release" || die "versione non valida: $release"
  fetch_release "$release" "$work"
  archive="$work/spuntino-$release-linux-x64.tar.gz"
fi
[ -n "${version:-}" ] || version="$(extract_release "$archive")"

# --- Configuration (written once; an existing file is never overwritten) -----------------------------
if [ ! -f "$ENV_FILE" ]; then
  say "Scrivo $ENV_FILE"
  trust=loopback
  [ "$cloudflare" -eq 1 ] && trust=cloudflare
  umask 027
  cat >"$ENV_FILE" <<EOF
# Spuntino: configurazione (vedi .env.example nella release per tutte le variabili).
NODE_ENV=production
APP_BASE_URL=https://$domain
HOST=127.0.0.1
PORT=3000
TRUST_PROXY=$trust
LOG_LEVEL=info
# L'host nella query (il socket locale) vince su localhost: autenticazione peer, nessuna password.
DATABASE_URL=postgres://$SERVICE_USER@localhost/spuntino?host=/var/run/postgresql
# Cifra 2FA, password dei NAS, configurazione del cloud e backup. Conservane una copia fuori dal server: senza, i backup non si aprono.
APP_SECRET_KEY=$(head -c 32 /dev/urandom | base64)
UPLOADS_DIR=/var/lib/spuntino/uploads
BACKUP_DIR=/var/backups/spuntino
UPDATE_CHECK_REPO=$DEFAULT_REPO
EOF
  chown root:"$SERVICE_USER" "$ENV_FILE"
  chmod 0640 "$ENV_FILE"
  umask 022
else
  say "$ENV_FILE esiste già: lo lascio com'è"
fi

# --- Service and CLI ---------------------------------------------------------------------------------
install_system_files "$version"
switch_to "$version"
systemctl enable "$SERVICE" >/dev/null
systemctl restart "$SERVICE"
say "Avvio Spuntino $version (prima applica le migrazioni)"
wait_ready || {
  journalctl -u "$SERVICE" -n 40 --no-pager >&2 || true
  die "Spuntino non risponde su /readyz"
}

# --- Caddy ---------------------------------------------------------------------------------------------
if [ "$proxy" = caddy ]; then
  say "Configuro Caddy per $domain"
  caddyfile=/etc/caddy/Caddyfile
  if [ -f "$caddyfile" ] && ! grep -q '^# spuntino' "$caddyfile"; then
    cp "$caddyfile" "$caddyfile.prima-di-spuntino"
    warn "il Caddyfile esistente è stato salvato in $caddyfile.prima-di-spuntino"
  fi
  {
    echo "# spuntino: scritto da install.sh (vedi https://ivanerricis.github.io/spuntino/install/reach)"
    echo "$domain {"
    [ "$tls" = internal ] && printf '\ttls internal\n'
    printf '\tencode zstd gzip\n'
    printf '\treverse_proxy 127.0.0.1:3000\n'
    echo "}"
  } >"$caddyfile"
  caddy validate --config "$caddyfile" --adapter caddyfile >/dev/null 2>&1 || die "Caddyfile non valido"
  systemctl enable caddy >/dev/null
  # Right after the package is installed Caddy may not take a reload yet: fall back to a restart.
  if ! systemctl reload caddy 2>/dev/null; then
    systemctl restart caddy || {
      journalctl -u caddy -n 30 --no-pager >&2 || true
      die "Caddy non parte: vedi sopra"
    }
  fi
fi

# --- Cloudflare Tunnel ----------------------------------------------------------------------------------
if [ "$tunnel" -eq 1 ]; then
  # shellcheck source=deploy/cloudflare-tunnel.sh
  . "$here/cloudflare-tunnel.sh"
  port="$(env_value PORT)"
  setup_cloudflare_tunnel "$domain" "${port:-3000}"
fi

# --- Firewall ------------------------------------------------------------------------------------------
if [ "$firewall" = yes ]; then
  say "Configuro il firewall"
  ufw default deny incoming >/dev/null
  ufw default allow outgoing >/dev/null
  mapfile -t ports < <(ssh_ports)
  if [ "${#ports[@]}" -eq 0 ]; then
    ports=(22)
    warn "porta di SSH non riconosciuta: apro la 22. Se usi un'altra porta: sudo ufw allow PORTA/tcp"
  fi
  say "SSH consentito sulla porta ${ports[*]}"
  IFS=',' read -ra nets <<<"$ssh_from"
  for port in "${ports[@]}"; do
    [ -n "$ssh_client" ] && ufw allow from "$ssh_client" to any port "$port" proto tcp comment 'SSH (sessione di installazione)' >/dev/null
    for net in "${nets[@]}"; do ufw allow from "$net" to any port "$port" proto tcp comment 'SSH dalla LAN' >/dev/null; done
  done
  if [ "$proxy" = caddy ] && [ "$cloudflare" -eq 0 ]; then
    ufw allow 80/tcp comment 'HTTP (certificato e redirect)' >/dev/null
    ufw allow 443/tcp comment 'HTTPS' >/dev/null
  fi
  ufw --force enable >/dev/null
fi

# --- Clock and security updates ------------------------------------------------------------------------
if [ "$tweaks" -eq 1 ]; then
  say "Orologio sincronizzato e aggiornamenti di sicurezza automatici"
  timedatectl set-ntp true || warn "impossibile attivare la sincronizzazione dell'orologio"
  cat >/etc/apt/apt.conf.d/20auto-upgrades <<'EOF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
EOF
fi

# --- First administrator -------------------------------------------------------------------------------
say "Primo amministratore"
admin_out="$(spuntino admin create "$admin" 2>&1)" && created=1 || created=0
if [ "$created" -eq 1 ]; then
  printf '%s\n' "$admin_out"
elif grep -q 'Esiste già' <<<"$admin_out"; then
  say "L'utente $admin esiste già: nessun nuovo amministratore"
else
  printf '%s\n' "$admin_out" >&2
  die "creazione dell'amministratore non riuscita"
fi

echo
say "Controlli finali"
spuntino doctor || warn "qualche controllo non è passato: vedi sopra"
echo
say "Spuntino $version è installato: https://$domain"
echo "  - Conserva una copia di APP_SECRET_KEY (sudo grep APP_SECRET_KEY $ENV_FILE) in un posto sicuro."
[ "$proxy" = caddy ] && [ "$tls" = auto ] && [ "$cloudflare" -eq 0 ] &&
  echo "  - Il dominio deve puntare a questo server e le porte 80/443 devono arrivarci (certificato Let's Encrypt)."
[ "$tunnel" -eq 1 ] &&
  echo "  - Il traffico arriva dal tunnel Cloudflare: nessuna porta da aprire sul router."
echo "  - Aggiornamenti: sudo $CURRENT/deploy/update.sh"
