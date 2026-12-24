# shellcheck shell=bash
# Shared by install.sh, update.sh and rollback.sh. Paths follow site/install/files.md.
# Some variables are used only by the scripts that source this file.
# shellcheck disable=SC2034

APP_ROOT=/opt/spuntino
RELEASES="$APP_ROOT/releases"
CURRENT="$APP_ROOT/current"
HISTORY="$APP_ROOT/update-history.tsv"
ENV_FILE=/etc/spuntino/app.env
SERVICE=spuntino
SERVICE_USER=spuntino
DEFAULT_REPO=ivanerricis/spuntino
# Update from the admin panel: the app creates the request (its own folder), root writes the state (root's folder).
UPDATE_REQUEST_DIR=/var/lib/spuntino/update
UPDATE_REQUEST="$UPDATE_REQUEST_DIR/request"
UPDATE_STATE=/var/lib/spuntino-update
# Its presence keeps the update from the admin panel off across updates.
NO_PANEL_UPDATE=/etc/spuntino/no-panel-update
ROLLBACK_DOCS=https://ivanerricis.github.io/spuntino/install/update#rollback
# Shared by update.sh and rollback.sh. In /run, where only root can create files.
UPDATE_LOCK=/run/spuntino-update.lock

say() { printf '\033[1m==>\033[0m %s\n' "$*"; }
warn() { printf '\033[33mAttenzione:\033[0m %s\n' "$*" >&2; }
die() {
  printf '\033[31mErrore:\033[0m %s\n' "$*" >&2
  exit 1
}

require_root() { [ "$(id -u)" -eq 0 ] || die "esegui con sudo"; }

# One update or rollback at a time, until the script ends (fd 8). Root only (0600): whoever can open the file can
# lock it. Commands that may leave processes behind get "8>&-".
take_lock() {
  local mask
  mask="$(umask)"
  umask 077
  exec 8>>"$UPDATE_LOCK"
  umask "$mask"
  flock -n 8 || die "è già in corso un aggiornamento o un rollback: aspetta che finisca e riprova"
}

# Signals end the script through its EXIT trap, which puts the service back. After a dropped SSH session (or a
# closed pipe) there is nowhere left to write: the output goes to a file.
catch_signals() {
  trap 'exit 130' INT
  trap 'exit 143' TERM
  trap 'exec >>"$APP_ROOT/update-recovery.log" 2>&1; exit 129' HUP PIPE
}
# For the steps that must not be cut halfway (the recovery itself, a database restore).
ignore_signals() { trap '' INT TERM HUP PIPE; }

# Value of a variable in app.env (no shell evaluation of the file).
env_value() {
  [ -r "$ENV_FILE" ] || return 0
  sed -n "s/^$1=//p" "$ENV_FILE" | tail -n 1 | sed -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'$/\1/"
}

repo() {
  local r
  r="$(env_value UPDATE_CHECK_REPO)"
  [ -n "$r" ] && [ "$r" != off ] && printf '%s' "$r" || printf '%s' "$DEFAULT_REPO"
}

# check_proxy_trust <caddy|none> <cloudflare 0|1>: with TRUST_PROXY=cloudflare the app believes CF-Connecting-IP,
# which Caddy passes on as the client sent it: anyone could forge their address and dodge the attempt limits.
check_proxy_trust() {
  [ "$1" = caddy ] || return 0
  [ "$2" -eq 0 ] ||
    die "--cloudflare e --proxy caddy non si possono usare insieme: con Caddy davanti chiunque potrebbe falsificare il proprio indirizzo. Con il tunnel usa --cloudflare senza --proxy; senza Cloudflare togli --cloudflare"
  case "$(env_value TRUST_PROXY)" in
    cloudflare*)
      die "$ENV_FILE ha TRUST_PROXY=cloudflare: con Caddy davanti chiunque potrebbe falsificare il proprio indirizzo. Se usi il tunnel rilancia con --proxy none; se non lo usi più scrivi TRUST_PROXY=loopback in $ENV_FILE e rilancia"
      ;;
  esac
}

valid_version() { [[ "$1" =~ ^v[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ ]]; }

# version_lt <a> <b>: a is older than b, by the SemVer rules (a pre-release is older than its release).
version_lt() {
  local LC_ALL=C a="${1#v}" b="${2#v}" pre_a="" pre_b="" i
  local -a x y
  [[ "$a" != *-* ]] || pre_a="${a#*-}"
  [[ "$b" != *-* ]] || pre_b="${b#*-}"
  IFS=. read -ra x <<<"${a%%-*}"
  IFS=. read -ra y <<<"${b%%-*}"
  for i in 0 1 2; do
    ((10#${x[i]} == 10#${y[i]})) && continue
    ((10#${x[i]} < 10#${y[i]}))
    return
  done
  [ -n "$pre_a" ] || return 1
  [ -n "$pre_b" ] || return 0
  IFS=. read -ra x <<<"$pre_a"
  IFS=. read -ra y <<<"$pre_b"
  for ((i = 0; i < ${#x[@]} && i < ${#y[@]}; i++)); do
    [ "${x[i]}" != "${y[i]}" ] || continue
    # Numbers compare as numbers and come before words.
    if [[ "${x[i]}" =~ ^[0-9]+$ ]]; then
      [[ "${y[i]}" =~ ^[0-9]+$ ]] || return 0
      ((10#${x[i]} < 10#${y[i]}))
      return
    fi
    [[ ! "${y[i]}" =~ ^[0-9]+$ ]] || return 1
    [[ "${x[i]}" < "${y[i]}" ]]
    return
  done
  ((${#x[@]} < ${#y[@]}))
}

current_version() { basename "$(readlink -f "$CURRENT")"; }

# Number of migrations a release ships (forward-only, so a lower count means an older schema).
migration_count() {
  "$RELEASES/$1/node/bin/node" -e \
    'console.log(require(process.argv[1]).entries.length)' "$RELEASES/$1/drizzle/meta/_journal.json"
}

# Latest published release, from GitHub's redirect (no JSON parsing needed).
latest_version() {
  local url
  url="$(curl -fsSLI -o /dev/null -w '%{url_effective}' "https://github.com/$(repo)/releases/latest")" ||
    die "impossibile contattare GitHub"
  url="${url##*/}"
  valid_version "$url" || die "nessuna release pubblicata su $(repo)"
  printf '%s' "$url"
}

# fetch_release <vX.Y.Z> <dir>: downloads the archive and SHA256SUMS, checks the checksum.
fetch_release() {
  local version="$1" dir="$2" name base
  name="spuntino-$version-linux-x64.tar.gz"
  base="https://github.com/$(repo)/releases/download/$version"
  say "Scarico $name da $(repo)"
  curl -fsSL --proto '=https' -o "$dir/$name" "$base/$name" || die "download non riuscito: $base/$name"
  curl -fsSL --proto '=https' -o "$dir/SHA256SUMS" "$base/SHA256SUMS" || die "SHA256SUMS mancante nella release"
  verify_archive "$dir/$name" "$dir/SHA256SUMS"
}

verify_archive() {
  local archive="$1" sums="$2" expected actual
  expected="$(awk -v f="$(basename "$archive")" '$2 == f || $2 == "*" f { print $1 }' "$sums")"
  [ -n "$expected" ] || die "$(basename "$archive") non è in SHA256SUMS"
  actual="$(sha256sum "$archive" | awk '{ print $1 }')"
  [ "$expected" = "$actual" ] || die "checksum errato per $(basename "$archive"): archivio corrotto o alterato"
  say "Checksum verificato"
}

# extract_release <archive>: unpacks into releases/<version> (root-owned, read-only for the service). Prints the version.
extract_release() {
  local archive="$1" tmp version
  tmp="$(mktemp -d "$APP_ROOT/.extract.XXXXXX")"
  # Every step checks itself: errexit does not apply inside $(extract_release ...).
  tar -xzf "$archive" -C "$tmp" --no-same-owner || {
    rm -rf "$tmp"
    die "estrazione non riuscita: spazio su disco o archivio rovinato"
  }
  local top
  top="$(find "$tmp" -mindepth 1 -maxdepth 1 -type d | head -n 1)"
  [ -f "$top/VERSION" ] && [ -x "$top/node/bin/node" ] && [ -f "$top/dist/server/main.js" ] ||
    die "archivio non valido: mancano VERSION, node o dist"
  version="v$(cat "$top/VERSION")"
  valid_version "$version" || die "versione non valida nell'archivio: $version"
  if [ -d "$RELEASES/$version" ]; then
    place_release "$top" "$version"
    rm -rf "${tmp:?}"
  else
    { chown -R root:root "$top" && chmod -R go-w "$top" && mv "$top" "$RELEASES/$version"; } ||
      die "installazione della release $version non riuscita"
    rmdir "$tmp"
  fi
  printf '%s' "$version"
}

# place_release <source folder> <version>: releases/<version> is complete or absent, never half copied. A folder
# already there is compared with the source: an older install.sh, cut while copying, left it incomplete. The one
# the service is running is never replaced. Writes only to stderr (extract_release prints the version).
place_release() {
  local src="$1" dest="${RELEASES:?}/${2:?}" tmp="${APP_ROOT:?}/.copy-${2:?}"
  # What an interrupted attempt left (same file system as the releases, but not one of them).
  rm -rf "${tmp:?}"
  if [ -d "$dest" ]; then
    # install.sh run from the installed release itself: there is nothing to compare with.
    [ "$(readlink -f "$src")" != "$(readlink -f "$dest")" ] || return 0
    if diff -rq --no-dereference "$src" "$dest" >/dev/null 2>&1; then
      # Same files: a copy cut before these two steps left the owner of the source.
      { chown -R root:root "$dest" && chmod -R go-w "$dest"; } || die "permessi di $dest non sistemati"
      return 0
    fi
    if [ "$(readlink -f "$CURRENT")" = "$(readlink -f "$dest")" ] && systemctl is-active --quiet "$SERVICE"; then
      warn "$dest è diversa da quella da installare, ma è in uso: la lascio com'è"
      return 0
    fi
    warn "$dest è incompleta o diversa da quella da installare: la sostituisco"
  fi
  { cp -a "$src" "$tmp" && chown -R root:root "$tmp" && chmod -R go-w "$tmp" && rm -rf "${dest:?}" && mv -T "$tmp" "$dest"; } || {
    rm -rf "${tmp:?}"
    die "installazione della release $2 non riuscita: spazio su disco?"
  }
}

switch_to() {
  ln -sfn "releases/$1" "$CURRENT.new" &&
    mv -T "$CURRENT.new" "$CURRENT"
}

# Waits for /readyz (database reachable, migrations applied). Migrations can take a while on big databases.
wait_ready() {
  local port i
  port="$(env_value PORT)"
  port="${port:-3000}"
  for i in $(seq 1 90); do
    curl -fsS -o /dev/null "http://127.0.0.1:$port/readyz" 2>/dev/null && return 0
    [ "$i" -eq 90 ] || sleep 1
  done
  return 1
}

# Runs the CLI of a given release as the service user (rollback uses the target release's CLI).
cli_of() {
  local version="$1"
  shift
  runuser -u "$SERVICE_USER" -- "$RELEASES/$version/node/bin/node" --env-file="$ENV_FILE" \
    "$RELEASES/$version/dist/server/cli.js" "$@" 8>&-
}

# restore_backup <version> <file>: a restore must not be cut halfway. It runs in its own session, out of reach of
# Ctrl+C and of a closing terminal (Node does not keep the signals the script ignores), and its output is captured
# so that a dead terminal cannot break it either. It keeps the lock on purpose: if the script is killed, no other
# update may start over a running restore.
restore_backup() {
  local out code=0
  out="$(setsid -w runuser -u "$SERVICE_USER" -- "$RELEASES/$1/node/bin/node" --env-file="$ENV_FILE" \
    "$RELEASES/$1/dist/server/cli.js" backup restore "$2" 2>&1)" || code=$?
  printf '%s\n' "$out" || true
  return "$code"
}

# make_user_dir <folder>: a folder inside one the service user owns, made as that user. Done by root, a link put
# there in the meantime would hand over any folder of the system. Never fatal.
make_user_dir() {
  # shellcheck disable=SC2016 # expanded by the inner shell
  runuser -u "$SERVICE_USER" -- sh -c 'mkdir -p -- "$1" && chmod 0750 -- "$1" && [ -w "$1" ]' sh "$1" ||
    warn "$1 non è una cartella utilizzabile da $SERVICE_USER: controllala con sudo ls -ld $1"
}

# install_system_files <version>: the systemd units and the CLI wrapper of that release, the packages it needs,
# plus the folders of the update from the admin panel. Releases older than 1.2 have no updater: it is switched off with them, as it is when the
# admin created $NO_PANEL_UPDATE.
install_system_files() {
  local dir="$RELEASES/$1/deploy"
  install -m 0644 "$dir/spuntino.service" /etc/systemd/system/spuntino.service
  install -m 0755 "$dir/spuntino-cli" /usr/local/bin/spuntino
  if [ -f "$dir/ensure-packages.sh" ]; then
    bash "$dir/ensure-packages.sh" 8>&- || warn "pacchetti di sistema non installati: l'aggiornamento prosegue"
  fi
  if [ ! -e "$NO_PANEL_UPDATE" ] && [ -f "$dir/spuntino-update.path" ] && [ -f "$dir/update-runner.sh" ]; then
    # Never keep a link (or a file) in place of the request folder; an empty one left by root is made again.
    # shellcheck disable=SC2016 # expanded by the inner shell
    runuser -u "$SERVICE_USER" -- sh -c \
      'if [ -L "$1" ] || [ ! -d "$1" ]; then rm -f -- "$1"; elif [ ! -O "$1" ]; then rmdir -- "$1"; fi' \
      sh "$UPDATE_REQUEST_DIR" || true
    make_user_dir "$UPDATE_REQUEST_DIR"
    install -d -m 0750 -o root -g "$SERVICE_USER" "$UPDATE_STATE"
    install -m 0644 "$dir/spuntino-update.service" "$dir/spuntino-update.path" /etc/systemd/system/
    systemctl daemon-reload
    systemctl enable --now spuntino-update.path >/dev/null 2>&1 ||
      warn "spuntino-update.path non attivato: l'aggiornamento dal pannello non funzionerà"
    # Tells the app that the updater is installed (and which release installed it).
    printf '%s\n' "$1" >"$UPDATE_STATE/runner"
    chown root:"$SERVICE_USER" "$UPDATE_STATE/runner"
    chmod 0640 "$UPDATE_STATE/runner"
  else
    systemctl disable --now spuntino-update.path >/dev/null 2>&1 || true
    rm -f /etc/systemd/system/spuntino-update.path /etc/systemd/system/spuntino-update.service "$UPDATE_STATE/runner"
    systemctl daemon-reload
  fi
}

# write_update_status <state> <from> <to> <started> <finished> <exit code>: atomic, in root's folder.
# Every value is a checked version, an ISO time, a number or a fixed word, so the JSON needs no escaping.
write_update_status() {
  local state="$1" from="$2" to="$3" started="$4" finished="$5" code="$6" tmp
  valid_version "$from" || from=""
  valid_version "$to" || to=""
  [[ "$code" =~ ^[0-9]+$ ]] || code=null
  tmp="$(mktemp "$UPDATE_STATE/.status.XXXXXX")"
  printf '{"state":"%s","from":"%s","to":"%s","startedAt":"%s","finishedAt":"%s","exitCode":%s}\n' \
    "$state" "$from" "$to" "$started" "$finished" "$code" >"$tmp"
  chown root:"$SERVICE_USER" "$tmp"
  chmod 0640 "$tmp"
  mv -f "$tmp" "$UPDATE_STATE/status.json"
}

# Keeps the current release, the one before it and one more; older ones are removed.
prune_releases() {
  local keep_current keep
  keep_current="$(current_version)"
  keep=0
  while read -r dir; do
    local v
    v="$(basename "$dir")"
    [ "$v" = "$keep_current" ] && continue
    keep=$((keep + 1))
    if [ "$keep" -gt 2 ]; then
      say "Rimuovo la release vecchia $v"
      rm -rf "$dir"
    fi
  done < <(find "$RELEASES" -mindepth 1 -maxdepth 1 -type d -printf '%T@ %p\n' | sort -rn | cut -d' ' -f2-)
}
