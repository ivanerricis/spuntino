# shellcheck shell=bash
# Shared by install.sh, update.sh and rollback.sh. Paths follow docs/installazione.md.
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

say() { printf '\033[1m==>\033[0m %s\n' "$*"; }
warn() { printf '\033[33mAttenzione:\033[0m %s\n' "$*" >&2; }
die() {
  printf '\033[31mErrore:\033[0m %s\n' "$*" >&2
  exit 1
}

require_root() { [ "$(id -u)" -eq 0 ] || die "esegui con sudo"; }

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

valid_version() { [[ "$1" =~ ^v[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ ]]; }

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
  tar -xzf "$archive" -C "$tmp" --no-same-owner
  local top
  top="$(find "$tmp" -mindepth 1 -maxdepth 1 -type d | head -n 1)"
  [ -f "$top/VERSION" ] && [ -x "$top/node/bin/node" ] && [ -f "$top/dist/server/main.js" ] ||
    die "archivio non valido: mancano VERSION, node o dist"
  version="v$(cat "$top/VERSION")"
  valid_version "$version" || die "versione non valida nell'archivio: $version"
  if [ -d "$RELEASES/$version" ]; then
    rm -rf "$tmp"
  else
    chown -R root:root "$top"
    chmod -R go-w "$top"
    mv "$top" "$RELEASES/$version"
    rmdir "$tmp"
  fi
  printf '%s' "$version"
}

switch_to() {
  ln -sfn "releases/$1" "$CURRENT.new"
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
    "$RELEASES/$version/dist/server/cli.js" "$@"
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
