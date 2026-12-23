#!/usr/bin/env bash
# Goes back to a release still installed in /opt/spuntino/releases.
#   sudo /opt/spuntino/current/deploy/rollback.sh            the release the current one was updated from
#   sudo /opt/spuntino/current/deploy/rollback.sh v1.1.0     a specific one
# If the current release added migrations, the database is restored from the backup taken
# before updating to it: whatever was saved after that update is lost (asks for confirmation; --yes skips it).
# Repeating it goes further back (earlier rollbacks do not count as updates). Only one update or rollback at a time.
# An error before the restore starts puts the current release back; a failed restore leaves the service stopped.
set -euo pipefail
# shellcheck source=deploy/lib.sh
. "$(dirname "$(readlink -f "$0")")/lib.sh"

target="" yes=0
while [ $# -gt 0 ]; do
  case "$1" in
    --yes) yes=1; shift ;;
    -h | --help) awk 'NR > 1 && /^#/ { sub(/^# ?/, ""); print; next } NR > 1 { exit }' "$0"; exit 0 ;;
    v*) target="$1"; shift ;;
    *) die "argomento non valido: $1" ;;
  esac
done

require_root
take_lock
from="$(current_version)"
if [ -z "$target" ]; then
  [ -f "$HISTORY" ] || die "nessun aggiornamento registrato: indica la versione (es. rollback.sh v1.1.0)"
  target="$(awk -F'\t' -v to="$from" '$3 == to && $4 != "rollback" { v = $2 } END { print v }' "$HISTORY")"
  [ -n "$target" ] || die "non trovo da quale versione si è arrivati alla $from: indicala tu"
fi
valid_version "$target" || die "versione non valida: $target"
[ "$target" != "$from" ] || die "la $target è già quella attiva"
[ -x "$RELEASES/$target/node/bin/node" ] || die "la $target non è installata in $RELEASES"

# Read now: a count that fails must not look like "schema unchanged".
unreadable="non riesco a leggere le migrazioni delle release: nessuna modifica fatta"
from_count="$(migration_count "$from")" || die "$unreadable"
target_count="$(migration_count "$target")" || die "$unreadable"

restore=""
if [ "$from_count" -gt "$target_count" ]; then
  restore="$(awk -F'\t' -v from="$target" -v to="$from" '$2 == from && $3 == to { b = $4 } END { print b }' "$HISTORY" 2>/dev/null || true)"
  [ -n "$restore" ] && [ -f "$restore" ] ||
    die "la $from ha modificato il database e manca il backup fatto prima di passare dalla $target: ripristina a mano un backup (spuntino backup list)"
  warn "la $from ha modificato il database: verrà ripristinato $restore"
  warn "tutto quello che è stato salvato dopo quell'aggiornamento andrà perso"
  if [ "$yes" -ne 1 ]; then
    read -r -p "Continuare? Scrivi sì per confermare: " answer
    [ "$answer" = "sì" ] || [ "$answer" = "si" ] || die "annullato"
  fi
fi

# armed: an error or an interruption puts $from back. Only while the database surely still matches it.
phase=idle
# shellcheck disable=SC2317,SC2329 # called by the EXIT trap
on_exit() {
  local code=$?
  trap - EXIT
  ignore_signals
  set +e
  [ "$phase" = armed ] || exit "$code"
  [ "$code" -ne 0 ] || code=1
  warn "rollback non riuscito: rimetto in servizio la $from"
  systemctl stop "$SERVICE"
  install_system_files "$from" || warn "file di sistema della $from non reinstallati del tutto"
  [ "$(current_version)" = "$from" ] || switch_to "$from" ||
    die "non riesco a tornare alla $from, Spuntino resta fermo: vedi $ROLLBACK_DOCS"
  systemctl start "$SERVICE"
  wait_ready || die "la $from non risponde: controlla journalctl -u $SERVICE"
  warn "Spuntino è di nuovo attivo con la $from, il rollback non è stato fatto"
  exit "$code"
}
trap on_exit EXIT
catch_signals

say "Rollback $from -> $target"
phase=armed
systemctl stop "$SERVICE"
install_system_files "$target"
switch_to "$target"
if [ -n "$restore" ]; then
  # From here on $from is never started again: the database is changing.
  phase=idle
  ignore_signals
  restore_backup "$target" "$restore" ||
    die "ripristino non riuscito: il servizio è fermo, vedi $ROLLBACK_DOCS"
elif [ "$target_count" -gt "$from_count" ]; then
  # A newer release: once started it migrates the database.
  phase=idle
fi
systemctl start "$SERVICE" || warn "avvio della $target non riuscito"
wait_ready || die "la $target non risponde: controlla journalctl -u $SERVICE"
phase=idle
printf '%s\t%s\t%s\t%s\n' "$(date -u +%FT%TZ)" "$from" "$target" "rollback" >>"$HISTORY"
say "Spuntino $target è attivo"
