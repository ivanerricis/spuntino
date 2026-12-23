#!/usr/bin/env bash
# Updates Spuntino to a release published on GitHub (or a local archive).
#   sudo /opt/spuntino/current/deploy/update.sh            latest release
#   sudo /opt/spuntino/current/deploy/update.sh v1.2.0     a specific version
#   sudo /opt/spuntino/current/deploy/update.sh --file spuntino-v1.2.0-linux-x64.tar.gz [--sums SHA256SUMS]
# A version older than the installed one is refused: to go back use rollback.sh. --allow-downgrade installs it anyway,
# without taking the database back. Only one update or rollback can run at a time.
# Order: stop, backup with the OLD release, switch, start (migrations), check /readyz.
# If the new release does not become ready, it goes back by itself (restoring the backup if the schema changed).
# Any other error or interruption after the stop puts the previous release back in service too.
set -euo pipefail
# shellcheck source=deploy/lib.sh
. "$(dirname "$(readlink -f "$0")")/lib.sh"

usage() {
  awk 'NR > 1 && /^#/ { sub(/^# ?/, ""); print; next } NR > 1 { exit }' "$0"
  exit "${1:-0}"
}

target="" file="" sums="" allow_downgrade=0
while [ $# -gt 0 ]; do
  case "$1" in
    --file) file="${2:?}"; shift 2 ;;
    --sums) sums="${2:?}"; shift 2 ;;
    --allow-downgrade) allow_downgrade=1; shift ;;
    -h | --help) usage ;;
    v*) target="$1"; shift ;;
    *) usage 64 ;;
  esac
done

require_root
# Before reading the installed version: another run could be changing it.
take_lock
[ -L "$CURRENT" ] || die "Spuntino non risulta installato in $APP_ROOT (usa install.sh)"
from="$(current_version)"

older_refused() { [ "$allow_downgrade" -eq 0 ] && version_lt "$1" "$from"; }
downgrade_error() {
  die "la $1 è più vecchia della versione installata ($from): nessuna modifica fatta. Per tornare indietro usa rollback.sh, oppure ripeti con --allow-downgrade"
}

# What the EXIT trap has to undo:
#   idle     nothing stopped, or nothing left that is safe to do
#   stopped  service stopped, files and database still of $from
#   files    system files or "current" possibly of $to, which never ran: database untouched
#   started  $to was started and may have migrated the database
#   done     $to is ready
phase=idle

# Back to $from after $to was started. Disarms the recovery first: the old release must never start by itself on a
# migrated or half restored database.
go_back() {
  phase=idle
  ignore_signals
  # Every step that matters checks itself: a failed message (dead terminal) must not stop the return.
  set +e
  systemctl stop "$SERVICE" || warn "arresto della $to non riuscito"
  # Checked before touching "current": a release left running must stay the one that a restart picks up.
  if [ "$to_count" -gt "$from_count" ] && systemctl is-active --quiet "$SERVICE"; then
    die "il servizio non si ferma, database non ripristinato: vedi $ROLLBACK_DOCS"
  fi
  install_system_files "$from" || warn "file di sistema della $from non reinstallati del tutto"
  switch_to "$from" || die "non riesco a tornare alla $from, Spuntino va lasciato fermo: vedi $ROLLBACK_DOCS"
  if [ "$to_count" -gt "$from_count" ]; then
    say "La $to ha modificato il database: ripristino il backup di prima dell'aggiornamento"
    restore_backup "$from" "$backup" ||
      die "ripristino non riuscito, Spuntino resta fermo: vedi $ROLLBACK_DOCS"
  fi
  systemctl start "$SERVICE" || warn "avvio della $from non riuscito"
  wait_ready || die "anche la $from non risponde: controlla journalctl -u $SERVICE"
}

# shellcheck disable=SC2317,SC2329 # called by the EXIT trap
on_exit() {
  local code=$?
  trap - EXIT
  ignore_signals
  set +e
  rm -rf "$work"
  case "$phase" in idle | done) exit "$code" ;; esac
  [ "$code" -ne 0 ] || code=1
  warn "aggiornamento interrotto a metà: rimetto in servizio la $from"
  if [ "$phase" = started ]; then
    go_back
  else
    if [ "$phase" = files ]; then
      install_system_files "$from" || warn "file di sistema della $from non reinstallati del tutto"
      [ "$(current_version)" = "$from" ] || switch_to "$from" ||
        die "non riesco a tornare alla $from, Spuntino resta fermo: vedi $ROLLBACK_DOCS"
    fi
    systemctl start "$SERVICE"
    wait_ready || die "la $from non risponde: controlla journalctl -u $SERVICE"
  fi
  warn "Spuntino è di nuovo attivo con la $from, l'aggiornamento non è stato fatto"
  exit "$code"
}

work="$(mktemp -d)"
trap on_exit EXIT
catch_signals

if [ -n "$file" ]; then
  [ -f "$file" ] || die "file non trovato: $file"
  if [ -n "$sums" ]; then verify_archive "$file" "$sums"; else warn "nessun SHA256SUMS: checksum non verificato"; fi
  archive="$file"
else
  [ -n "$target" ] || target="$(latest_version)"
  valid_version "$target" || die "versione non valida: $target (esempio: v1.2.0)"
  if [ "$target" = "$from" ]; then
    # Also installs what a newer update.sh brings (e.g. the update from the admin panel after 1.1 -> 1.2).
    install_system_files "$from"
    say "Spuntino è già alla versione $from"
    exit 0
  fi
  ! older_refused "$target" || downgrade_error "$target"
  fetch_release "$target" "$work"
  archive="$work/spuntino-$target-linux-x64.tar.gz"
fi

installed="$(ls "$RELEASES")"
to="$(extract_release "$archive")"
[ "$to" != "$from" ] || {
  install_system_files "$from"
  say "Spuntino è già alla versione $from"
  exit 0
}

if older_refused "$to"; then
  # Only what this run has just unpacked.
  grep -qxF -- "$to" <<<"$installed" || rm -rf "${RELEASES:?}/$to"
  downgrade_error "$to"
fi

# Read now: a count that fails later must not look like "schema unchanged".
unreadable="non riesco a leggere le migrazioni delle release: nessuna modifica fatta"
from_count="$(migration_count "$from")" || die "$unreadable"
to_count="$(migration_count "$to")" || die "$unreadable"

[ "$to_count" -ge "$from_count" ] ||
  warn "la $to ha meno migrazioni della $from: il database resta com'è (per riportarlo indietro usa rollback.sh)"
say "Aggiornamento $from -> $to"
phase=stopped
systemctl stop "$SERVICE"

# Backup with the old release, while nothing writes to the database.
say "Backup prima dell'aggiornamento"
if ! out="$(cli_of "$from" backup run --pre-update 2>&1)"; then
  printf '%s\n' "$out" >&2
  die "backup non riuscito: aggiornamento annullato, resta la $from"
fi
backup="$(printf '%s\n' "$out" | sed -n 's/^Backup creato: //p' | tail -n 1)"
[ -n "$backup" ] || die "percorso del backup non trovato nell'output della CLI"
printf '%s\t%s\t%s\t%s\n' "$(date -u +%FT%TZ)" "$from" "$to" "$backup" >>"$HISTORY"

phase=files
install_system_files "$to"
switch_to "$to"
phase=started
# A failed start is left to wait_ready, which goes back to $from.
systemctl start "$SERVICE" || warn "avvio della $to non riuscito"

if wait_ready; then
  phase='done'
  say "Spuntino $to è attivo"
  prune_releases
  exit 0
fi

warn "la $to non risponde su /readyz: torno alla $from"
journalctl -u "$SERVICE" -n 30 --no-pager >&2 || true
go_back
die "aggiornamento non riuscito, Spuntino è tornato alla $from"
