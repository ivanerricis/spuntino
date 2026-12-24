---
title: Server commands
description: The spuntino commands to run on the server with sudo, for accounts, backups and diagnostics.
---

# Server commands

This page lists the `spuntino` commands for anyone with access to the server, to use when the app is not enough. On the server, run them with `sudo`.

| Command | What it does |
|---|---|
| `spuntino version` | Installed version |
| `spuntino doctor` | Checks database, migrations, backup tools, folders, clock and, behind Cloudflare, the tunnel |
| `spuntino admin create <username>` | Creates an administrator with a temporary password (shown once, works for 7 days) |
| `spuntino admin reset-password <username>` | New temporary password for any user, devices signed out |
| `spuntino backup run` | Immediate backup |
| `spuntino backup list` | List of backups |
| `spuntino backup restore <file>` | Restore from a file (makes a safety backup first) |
| `spuntino backup identity` | Key to open a downloaded backup by hand |
| `spuntino sessions purge` | Runs now the clean-up the server does by itself every 6 hours. Besides expired sessions and log entries older than 90 days, it **permanently deletes** places in the trash for more than 30 days and accounts whose deletion is due, and moves away photos no longer linked |
| `spuntino db migrate` | Applies the migrations (the service already does it at start-up) |

Operations run from here go into the [activity log](/en/admin/categories-log) as **System**.
