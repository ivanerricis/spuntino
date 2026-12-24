---
title: What you need
description: "What you need to install Spuntino on your own server: a machine, a domain, SSH access."
---

# What you need

This section takes Spuntino to a server of your own: installation, HTTPS, updates, rollback and changing domain. It is for whoever looks after the server.

Everything is done with three scripts included in every release: `install.sh`, `update.sh` and `rollback.sh`.

## Requirements

- **A Debian 13 machine** (Ubuntu 24.04 works too), x86_64, with systemd. On Proxmox I recommend a VM, not an LXC container.
  - 1-2 vCPUs, 1-2 GB of RAM, 10-20 GB of disk (plus space for photos and backups).
- **A domain name** (e.g. `spuntino.example.com`), even for home-only use: the PWA and secure cookies require HTTPS.
- **SSH access** to the machine with a user that can use `sudo`.

The script installs the rest by itself: PostgreSQL (the distribution's version: 17 on Debian 13, 16 on Ubuntu 24.04), Caddy and the backup tools (`pg_dump`, `age`, `tar`, `smbclient`, `rclone`). Node.js is included in the release: you don't need to install it.

## Next steps

1. [Reaching the app](/en/install/reach): choose how it will be reached.
2. [Installation](/en/install/install): install it and take the first steps.
3. [Files and paths](/en/install/files): where everything is, and the useful commands.
4. [Update and roll back](/en/install/update)
5. [Changing domain](/en/install/domain)
6. [Server security](/en/install/server-security)
7. [Troubleshooting](/en/install/troubleshooting)
