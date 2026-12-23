#!/usr/bin/env bash
# Run by spuntino-update.service (root) when the admin panel asks for an update.
# It updates to the latest published release with update.sh, and writes the outcome where the app can read it:
#   /var/lib/spuntino-update/status.json   state, versions, times (root:spuntino 0640)
#   /var/lib/spuntino-update/last.log      the output of update.sh, last 200 lines
# The request file belongs to the service user: it is removed, never read or followed. No version, archive or
# option ever comes from it, so a compromised app can at most ask for the update an admin could run anyway.
set -uo pipefail
# shellcheck source=deploy/lib.sh
. "$(dirname "$(readlink -f "$0")")/lib.sh"

require_root
# Whatever happens, the request goes: otherwise the .path unit would start this service again as soon as it ends.
# It goes only after "running" is written: the app always sees one or the other, never the previous outcome alone.
tmp=
# Removed as the service user: it owns the folder, and could turn it into a link to one of root's.
remove_request() { runuser -u "$SERVICE_USER" -- rm -f -- "$UPDATE_REQUEST"; }
trap 'remove_request; [ -z "$tmp" ] || rm -f -- "$tmp"' EXIT
[ -d "$UPDATE_STATE" ] || die "manca $UPDATE_STATE: lancia di nuovo update.sh per installare l'aggiornamento dal pannello"

exec 9>"$UPDATE_STATE/lock"
flock -n 9 || {
  warn "un aggiornamento è già in corso"
  exit 0
}

from="$(current_version)"
started="$(date -u +%FT%TZ)"
write_update_status running "$from" "" "$started" "" ""
remove_request

tmp="$(mktemp "$UPDATE_STATE/.log.XXXXXX")"
# SPUNTINO_UPDATE_ARGS can only come from root-owned unit files (the CI test points it at a local archive).
# shellcheck disable=SC2086
"$RELEASES/$from/deploy/update.sh" ${SPUNTINO_UPDATE_ARGS:-} 2>&1 | tee "$tmp"
code="${PIPESTATUS[0]}"

to="$(current_version)"
if [ "$code" -ne 0 ]; then
  state=failed
elif [ "$to" = "$from" ]; then
  state=up_to_date
else
  state=succeeded
fi
# Colours off, last lines only: the admin panel shows them as they are.
sed 's/\x1b\[[0-9;]*m//g' "$tmp" | tail -n 200 >"$tmp.clean"
install -m 0640 -o root -g "$SERVICE_USER" "$tmp.clean" "$UPDATE_STATE/last.log"
rm -f "$tmp.clean"
write_update_status "$state" "$from" "$to" "$started" "$(date -u +%FT%TZ)" "$code"
exit "$code"
