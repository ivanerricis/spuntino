#!/usr/bin/env bash
# Installs Spuntino with one command: downloads the latest release (or the one given with --version),
# checks its SHA256SUMS, extracts it and starts its install.sh. Every other option goes to install.sh.
#
#   wget https://github.com/ivanerricis/spuntino/releases/latest/download/get.sh
#   sudo bash get.sh                                       asks for everything it needs
#   sudo bash get.sh --domain spuntino.example.org --cloudflare-tunnel
#
# Options of this script:
#   --version vX.Y.Z     a precise release instead of the latest one
#   --repo OWNER/NAME    GitHub repository of the releases (default ivanerricis/spuntino)
set -euo pipefail

repo=ivanerricis/spuntino version="" pass=()
while [ $# -gt 0 ]; do
  case "$1" in
    --version) version="${2:?}"; shift 2 ;;
    --repo) repo="${2:?}"; pass+=(--repo "$2"); shift 2 ;;
    -h | --help) awk 'NR > 1 && /^#/ { sub(/^# ?/, ""); print; next } NR > 1 { exit }' "$0"; exit 0 ;;
    *) pass+=("$1"); shift ;;
  esac
done

say() { printf '\033[1m==>\033[0m %s\n' "$*"; }
die() {
  printf '\033[31mErrore:\033[0m %s\n' "$*" >&2
  exit 1
}
valid_version() { [[ "$1" =~ ^v[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ ]]; }

[ "$(id -u)" -eq 0 ] || die "esegui con sudo: sudo bash get.sh"
[[ "$repo" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || die "repository non valido: $repo"
if ! command -v curl >/dev/null 2>&1; then
  say "Installo curl"
  DEBIAN_FRONTEND=noninteractive apt-get update -qq
  DEBIAN_FRONTEND=noninteractive apt-get install -y -qq curl ca-certificates >/dev/null
fi

if [ -z "$version" ]; then
  url="$(curl -fsSLI -o /dev/null -w '%{url_effective}' "https://github.com/$repo/releases/latest")" ||
    die "impossibile contattare GitHub"
  version="${url##*/}"
fi
valid_version "$version" || die "nessuna release valida trovata (${version:-vuota})"

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
name="spuntino-$version-linux-x64"
base="https://github.com/$repo/releases/download/$version"
say "Scarico Spuntino $version"
curl -fsSL --proto '=https' -o "$work/$name.tar.gz" "$base/$name.tar.gz" || die "download non riuscito: $base/$name.tar.gz"
curl -fsSL --proto '=https' -o "$work/SHA256SUMS" "$base/SHA256SUMS" || die "SHA256SUMS mancante nella release"
(cd "$work" && sha256sum --quiet -c SHA256SUMS) || die "checksum errato: archivio corrotto o alterato"
say "Checksum verificato"
tar -xzf "$work/$name.tar.gz" -C "$work" --no-same-owner
[ -x "$work/$name/deploy/install.sh" ] || die "install.sh non trovato nell'archivio"

# With "curl ... | sudo bash" the standard input is this script: install.sh asks on the terminal instead.
if [ ! -t 0 ] && { : </dev/tty; } 2>/dev/null; then
  "$work/$name/deploy/install.sh" "${pass[@]}" </dev/tty
else
  "$work/$name/deploy/install.sh" "${pass[@]}"
fi
