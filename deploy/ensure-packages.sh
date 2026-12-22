#!/usr/bin/env bash
# Installs the system packages a newer release needs on a server installed before it (rclone, for the cloud
# copies, since 1.3). Never fails: without them everything else keeps working.
#   ensure-packages.sh            install now (install_system_files in lib.sh)
#   ensure-packages.sh --detach   install in the background (ExecStartPre of spuntino.service, as root)
# The second form is what reaches a server updating from 1.2: there the OLD update.sh and lib.sh run the whole
# update, and the only new code root runs is what the new unit file starts. It must return at once, otherwise
# the service would not be ready in time and the update would be rolled back.
set -uo pipefail
# shellcheck source=deploy/lib.sh
. "$(dirname "$(readlink -f "$0")")/lib.sh"

command -v rclone >/dev/null 2>&1 && exit 0
command -v apt-get >/dev/null 2>&1 || {
  warn "rclone mancante: installalo per le copie dei backup sul cloud"
  exit 0
}

if [ "${1:-}" = --detach ]; then
  systemd-run --quiet --no-block --collect --unit=spuntino-packages /bin/bash "$(readlink -f "$0")" ||
    warn "installazione di rclone non avviata: sudo apt-get install rclone"
  exit 0
fi

say "Installo rclone (copie dei backup sul cloud)"
export DEBIAN_FRONTEND=noninteractive
install_rclone() { apt-get -o DPkg::Lock::Timeout=300 install -y -qq rclone >/dev/null; }
# Package lists can be old: refresh them only when the first attempt fails.
install_rclone || { apt-get -o DPkg::Lock::Timeout=300 update -qq && install_rclone; } ||
  warn "rclone non installato: le copie sul cloud non funzioneranno (sudo apt-get install rclone)"
exit 0
