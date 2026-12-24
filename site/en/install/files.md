---
title: Files and paths
description: "Where Spuntino keeps releases, configuration, photos and backups, and useful server commands."
---

# Files and paths

Where the files of an installation are and which commands to use to check it. For whoever looks after the server.

## Paths

| Path | Contents |
|---|---|
| `/opt/spuntino/releases/vX.Y.Z` | The installed releases (the last three) |
| `/opt/spuntino/current` | Link to the active release |
| `/opt/spuntino/update-history.tsv` | History of updates and rollbacks, with the backup made before each one |
| `/etc/spuntino/app.env` | Configuration (root:spuntino, 0640). All variables are described in [`.env.example`](https://github.com/ivanerricis/spuntino/blob/main/.env.example) |
| `/var/lib/spuntino/uploads` | Photos of places and profile pictures |
| `/var/lib/spuntino/uploads-orphans` | Photos the database no longer knows: they stay here for 7 days, then they are deleted |
| `/var/backups/spuntino` | Encrypted local backups |
| `/var/lib/spuntino/update` | Where the app leaves the update request (owned by the service, 0750) |
| `/var/lib/spuntino-update` | Result and log of the last update from the panel (root:spuntino, 0750) |
| `/etc/spuntino/no-panel-update` | If it exists, [updating from the panel](/en/install/update#panel) stays off |
| `/usr/local/bin/spuntino` | The CLI: it always runs as the `spuntino` user, with the same configuration as the service |

## Useful commands

```sh
sudo systemctl status spuntino          # service status
sudo journalctl -u spuntino -f          # log (without passwords, codes or tokens)
sudo spuntino doctor                    # installation checks
sudo spuntino backup run                # immediate backup
sudo spuntino backup list               # list of backups
sudo spuntino admin reset-password NAME # new temporary password for a user
```

After changing `app.env`: `sudo systemctl restart spuntino`.
