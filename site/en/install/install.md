---
title: Installation
description: "Install Spuntino with two commands, learn the script's options and take the first steps."
---

# Installation

Here you install Spuntino on the server, and see what the script does and which options it accepts. For whoever looks after the server. First choose [how to reach the app](/en/install/reach).

## Quick install

On the server two commands are enough: `get.sh` downloads the latest release, verifies its checksum and starts `install.sh`, which asks for whatever is missing.

```sh
wget https://github.com/ivanerricis/spuntino/releases/latest/download/get.sh
sudo bash get.sh
```

The [`install.sh` options](#options) are passed to `get.sh`, for example with Cloudflare: `sudo bash get.sh --domain spuntino.example.com --cloudflare-tunnel`. With `--version vX.Y.Z` it installs a specific version. If `curl` is missing, `get.sh` installs it.

## Manual install

By hand, step by step (replace the version with the most recent one on the [releases page](https://github.com/ivanerricis/spuntino/releases)):

```sh
V=v1.0.0
curl -fLO https://github.com/ivanerricis/spuntino/releases/download/$V/spuntino-$V-linux-x64.tar.gz
curl -fLO https://github.com/ivanerricis/spuntino/releases/download/$V/SHA256SUMS
sha256sum -c SHA256SUMS
tar -xzf spuntino-$V-linux-x64.tar.gz
sudo ./spuntino-$V-linux-x64/deploy/install.sh --domain spuntino.example.com
```

Optional: every archive has a provenance attestation signed by GitHub Actions. With the `gh` CLI installed, you verify it with `gh attestation verify spuntino-$V-linux-x64.tar.gz --repo ivanerricis/spuntino`.

The script asks for whatever is missing (how the app is reached, domain, firewall) and can be run again: it does not overwrite the configuration, the key or a tunnel that is already configured. With Cloudflare: `sudo ./spuntino-$V-linux-x64/deploy/install.sh --domain spuntino.example.com --cloudflare-tunnel`.

## What the script does

1. Installs the system packages and creates the `spuntino` system user, with no shell.
2. Creates the `spuntino` database in PostgreSQL. The app reaches it through the local socket with *peer* authentication: **no database password** exists anywhere.
3. Copies the release to `/opt/spuntino/releases/vX.Y.Z` (owned by root: the service cannot modify its own code) and points the `current` link there.
4. Writes `/etc/spuntino/app.env` with a random `APP_SECRET_KEY`.
5. Installs and starts the `spuntino` service (systemd, sandboxed), which creates the tables on first start, and the units for [updating from the panel](/en/install/update#panel) (`spuntino-update.path` and `spuntino-update.service`).
6. Configures Caddy for your domain.
7. If you accept: the `ufw` firewall (incoming only SSH from your network and 80/443 for Caddy), a synchronised clock (**essential for two-step verification**) and Debian's automatic security updates.
8. Creates the first administrator and shows their temporary password **only once**.
9. Runs `spuntino doctor`, which checks the database, backup tools, folders and clock.

## Options {#options}

| Option | Meaning |
|---|---|
| `--domain NAME` | The app's domain name (required, asked if missing) |
| `--admin NAME` | Name of the first administrator (default `admin`) |
| `--proxy caddy\|none` | `none` for Nginx or a Caddy configured by hand |
| `--tls internal` | Certificate from Caddy's internal CA instead of Let's Encrypt (LAN only, see method (b) in [Local network only](/en/install/reach#local-network)) |
| `--cloudflare-tunnel` | Creates and starts the [Cloudflare Tunnel](/en/install/reach#cloudflare-tunnel), with the DNS record |
| `--cloudflare` | The app is behind a Cloudflare Tunnel that you configure: `TRUST_PROXY=cloudflare`, without Caddy. It cannot be used together with `--proxy caddy` |
| `--firewall` / `--no-firewall` | Configures or skips `ufw` (default: it asks) |
| `--ssh-from NETWORKS` | Networks allowed to use SSH, comma separated (default: the network you are connected from) |
| `--no-system-tweaks` | Leaves the clock and automatic updates alone |
| `--release FILE\|vX.Y.Z` | Another archive or another version (default: the release the script is in) |
| `--yes` | Asks nothing: uses the given options and the defaults |

The firewall opens the port SSH listens on (even if it is not 22) and always allows it from the address you are running the script from, so you don't get locked out.

## Right after

::: warning Warning
**Save a copy of `APP_SECRET_KEY`** in a password manager: `sudo grep APP_SECRET_KEY /etc/spuntino/app.env`. It encrypts two-step verification, the NAS and SMTP server passwords, the cloud configurations and **all backups**: without it, a backup cannot be opened, not even on a new server.
:::

Then:

1. Open `https://your-domain`, sign in with the administrator and the temporary password: you will be asked to change it, to add your email and to turn on two-step verification.
2. In **Settings → Administration → Backups** check the backup time and add a [NAS](/en/admin/nas) or a [cloud](/en/admin/cloud) for the second copy.
3. If you want address confirmations and **Forgot your password?**, configure SMTP in **Settings → Administration → Email** (see [Email](/en/admin/email)).
