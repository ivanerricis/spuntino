#!/usr/bin/env bash
# Goes back to a release still installed in /opt/spuntino/releases.
#   sudo /opt/spuntino/current/deploy/rollback.sh            the release before the current one
#   sudo /opt/spuntino/current/deploy/rollback.sh v1.1.0     a specific one
# If the current release added migrations, the database is restored from the backup taken
# before updating to it: whatever was saved after that update is lost (asks for confirmation; --yes skips it).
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
from="$(current_version)"
if [ -z "$target" ]; then
  [ -f "$HISTORY" ] || die "nessun aggiornamento registrato: indica la versione (es. rollback.sh v1.1.0)"
  target="$(awk -F'\t' -v to="$from" '$3 == to { v = $2 } END { print v }' "$HISTORY")"
  [ -n "$target" ] || die "non trovo da quale versione si è arrivati alla $from: indicala tu"
fi
valid_version "$target" || die "versione non valida: $target"
[ "$target" != "$from" ] || die "la $target è già quella attiva"
[ -x "$RELEASES/$target/node/bin/node" ] || die "la $target non è installata in $RELEASES"

restore=""
if [ "$(migration_count "$from")" -gt "$(migration_count "$target")" ]; then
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

say "Rollback $from -> $target"
systemctl stop "$SERVICE"
install -m 0644 "$RELEASES/$target/deploy/spuntino.service" /etc/systemd/system/spuntino.service
install -m 0755 "$RELEASES/$target/deploy/spuntino-cli" /usr/local/bin/spuntino
systemctl daemon-reload
switch_to "$target"
if [ -n "$restore" ]; then
  cli_of "$target" backup restore "$restore" || die "ripristino non riuscito: il servizio è fermo, vedi docs/installazione.md"
fi
systemctl start "$SERVICE"
wait_ready || die "la $target non risponde: controlla journalctl -u $SERVICE"
printf '%s\t%s\t%s\t%s\n' "$(date -u +%FT%TZ)" "$from" "$target" "rollback" >>"$HISTORY"
say "Spuntino $target è attivo"
