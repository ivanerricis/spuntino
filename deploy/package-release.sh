#!/usr/bin/env bash
# Builds release/spuntino-vX.Y.Z-linux-x64.tar.gz, its SHA256SUMS and the list of its npm components (SBOM,
# CycloneDX) from a built checkout (pnpm build).
# Runs on linux-x64 only (CI): native modules (sharp, argon2) must be the Linux ones.
# Bundles the official Node.js binary of the same version that ran the tests, checked against nodejs.org's
# signed SHASUMS256.txt (release keys from github.com/nodejs/release-keys).
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")/.."

[ "$(uname -s)-$(uname -m)" = Linux-x86_64 ] || {
  echo "package-release.sh va eseguito su Linux x86_64 (CI)" >&2
  exit 1
}
[ -f dist/server/main.js ] && [ -f dist/client/index.html ] || {
  echo "manca la build: esegui pnpm build" >&2
  exit 1
}

version="$(node -p 'require("./package.json").version')"
node_version="${NODE_VERSION:-$(node -p 'process.versions.node')}"
name="spuntino-v$version-linux-x64"
out=release
stage="$out/$name"
rm -rf "$out"
mkdir -p "$stage/deploy/examples"

echo "==> Codice e migrazioni"
cp -R dist drizzle package.json pnpm-lock.yaml pnpm-workspace.yaml LICENSE README.md CHANGELOG.md .env.example "$stage/"
cp deploy/install.sh deploy/update.sh deploy/rollback.sh deploy/lib.sh deploy/cloudflare-tunnel.sh deploy/spuntino.service deploy/spuntino-update.service deploy/spuntino-update.path deploy/update-runner.sh deploy/ensure-packages.sh \
  deploy/spuntino-cli "$stage/deploy/"
cp deploy/examples/* "$stage/deploy/examples/"
chmod 0755 "$stage"/deploy/*.sh "$stage/deploy/spuntino-cli"
rm -f "$stage"/dist/server/*.map
printf '%s\n' "$version" >"$stage/VERSION"

echo "==> Dipendenze di produzione (node_modules piatto, senza symlink)"
(cd "$stage" && pnpm install --prod --frozen-lockfile --config.node-linker=hoisted --ignore-scripts --reporter=silent)
rm -f "$stage/pnpm-lock.yaml" "$stage/pnpm-workspace.yaml"

echo "==> Elenco dei componenti (SBOM)"
pnpm sbom --sbom-format cyclonedx --sbom-type application --prod --lockfile-only --out "$out/spuntino-v$version-sbom.cdx.json"
[ -s "$out/spuntino-v$version-sbom.cdx.json" ]

echo "==> Node.js $node_version"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
tarball="node-v$node_version-linux-x64.tar.xz"
base="https://nodejs.org/dist/v$node_version"
curl -fsSL --proto '=https' -o "$work/$tarball" "$base/$tarball"
curl -fsSL --proto '=https' -o "$work/SHASUMS256.txt.asc" "$base/SHASUMS256.txt.asc"
# Pinned: a moving branch would let whoever can write to that repository choose the keys we trust.
# Bump it together with .nvmrc, and when gpgv reports an unknown key (a new Node releaser).
keys_commit=47a8f4e30fa1951b69510aa070a3e2d70b80307b
curl -fsSL --proto '=https' -o "$work/pubring.kbx" "https://github.com/nodejs/release-keys/raw/$keys_commit/gpg/pubring.kbx"
gpgv --keyring "$work/pubring.kbx" --output "$work/SHASUMS256.txt" "$work/SHASUMS256.txt.asc"
(cd "$work" && grep " $tarball\$" SHASUMS256.txt | sha256sum -c -)
mkdir -p "$stage/node/bin"
tar -xJf "$work/$tarball" -C "$work"
cp "$work/node-v$node_version-linux-x64/bin/node" "$stage/node/bin/node"
cp "$work/node-v$node_version-linux-x64/LICENSE" "$stage/node/LICENSE"

echo "==> Prova di avvio"
(cd "$stage" && node/bin/node -e 'require("sharp"); require("@node-rs/argon2"); console.log("moduli nativi ok")')
[ "$("$stage/node/bin/node" "$stage/dist/server/cli.js" version)" = "$version" ]

echo "==> Archivio"
tar --owner=0 --group=0 --numeric-owner -C "$out" -czf "$out/$name.tar.gz" "$name"
(cd "$out" && sha256sum "$name.tar.gz" >SHA256SUMS)
rm -rf "$stage"
ls -lh "$out"
