#!/usr/bin/env bash
# Updates Spuntino to a release published on GitHub (or a local archive).
#   sudo /opt/spuntino/current/deploy/update.sh            latest release
#   sudo /opt/spuntino/current/deploy/update.sh v1.2.0     a specific version
#   sudo /opt/spuntino/current/deploy/update.sh --file spuntino-v1.2.0-linux-x64.tar.gz [--sums SHA256SUMS]
# Order: stop, backup with the OLD release, switch, start (migrations), check /readyz.
# If the new release does not become ready, it goes back by itself (restoring the backup if the schema changed).
set -euo pipefail
# shellcheck source=deploy/lib.sh
. "$(dirname "$(readlink -f "$0")")/lib.sh"

usage() {
  awk 'NR > 1 && /^#/ { sub(/^# ?/, ""); print; next } NR > 1 { exit }' "$0"
  exit "${1:-0}"
}

target="" file="" sums=""
while [ $# -gt 0 ]; do
  case "$1" in
    --file) file="${2:?}"; shift 2 ;;
    --sums) sums="${2:?}"; shift 2 ;;
    -h | --help) usage ;;
    v*) target="$1"; shift ;;
    *) usage 64 ;;
  esac
done

require_root
[ -L "$CURRENT" ] || die "Spuntino non risulta installato in $APP_ROOT (usa install.sh)"
from="$(current_version)"

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

if [ -n "$file" ]; then
  [ -f "$file" ] || die "file non trovato: $file"
  if [ -n "$sums" ]; then verify_archive "$file" "$sums"; else warn "nessun SHA256SUMS: checksum non verificato"; fi
  archive="$file"
else
  [ -n "$target" ] || target="$(latest_version)"
  valid_version "$target" || die "versione non valida: $target (esempio: v1.2.0)"
  if [ "$target" = "$from" ]; then
    say "Spuntino è già alla versione $from"
    exit 0
  fi
  fetch_release "$target" "$work"
  archive="$work/spuntino-$target-linux-x64.tar.gz"
fi

to="$(extract_release "$archive")"
[ "$to" != "$from" ] || {
  say "Spuntino è già alla versione $from"
  exit 0
}

say "Aggiornamento $from -> $to"
systemctl stop "$SERVICE"

# Backup with the old release, while nothing writes to the database.
say "Backup prima dell'aggiornamento"
if ! out="$(cli_of "$from" backup run --pre-update 2>&1)"; then
  printf '%s\n' "$out" >&2
  systemctl start "$SERVICE"
  die "backup non riuscito: aggiornamento annullato, resta la $from"
fi
backup="$(printf '%s\n' "$out" | sed -n 's/^Backup creato: //p' | tail -n 1)"
[ -n "$backup" ] || die "percorso del backup non trovato nell'output della CLI"
printf '%s\t%s\t%s\t%s\n' "$(date -u +%FT%TZ)" "$from" "$to" "$backup" >>"$HISTORY"

install -m 0644 "$RELEASES/$to/deploy/spuntino.service" /etc/systemd/system/spuntino.service
install -m 0755 "$RELEASES/$to/deploy/spuntino-cli" /usr/local/bin/spuntino
systemctl daemon-reload
switch_to "$to"
systemctl start "$SERVICE"

if wait_ready; then
  say "Spuntino $to è attivo"
  prune_releases
  exit 0
fi

warn "la $to non risponde su /readyz: torno alla $from"
journalctl -u "$SERVICE" -n 30 --no-pager >&2 || true
systemctl stop "$SERVICE"
install -m 0644 "$RELEASES/$from/deploy/spuntino.service" /etc/systemd/system/spuntino.service
install -m 0755 "$RELEASES/$from/deploy/spuntino-cli" /usr/local/bin/spuntino
systemctl daemon-reload
switch_to "$from"
if [ "$(migration_count "$to")" -gt "$(migration_count "$from")" ]; then
  say "La $to ha modificato il database: ripristino il backup di prima dell'aggiornamento"
  cli_of "$from" backup restore "$backup" || die "ripristino non riuscito: vedi docs/installazione.md, sezione Rollback"
fi
systemctl start "$SERVICE"
wait_ready || die "anche la $from non risponde: controlla journalctl -u $SERVICE"
die "aggiornamento non riuscito, Spuntino è tornato alla $from"
