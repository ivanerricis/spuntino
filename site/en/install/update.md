---
title: Update and roll back
description: "Update Spuntino from the panel or the terminal, and go back to the previous version."
---

# Update and roll back

How to move to a new version, from the panel or the terminal, and how to go back to the previous one. For administrators and whoever looks after the server.

## Updating

When a new version comes out, administrators see **"Version X.Y.Z is available."** in the administration Overview, with a link to what's new. Once a day the server checks the releases on GitHub, without sending anything about the installation. Turn it off with `UPDATE_CHECK_REPO=off` in `app.env`.

You can update in two ways:

- **from the panel**: Settings → Administration → Updates, with **Update now** or with the scheduled update (see [Updates](/en/admin/updates));
- **from the terminal**, with the script.

In both cases the same `update.sh` runs. The panel always installs the latest published version; a specific version can only be chosen from the terminal:

```sh
sudo /opt/spuntino/current/deploy/update.sh            # latest version
sudo /opt/spuntino/current/deploy/update.sh v1.2.0     # a specific version
```

### What happens

1. it downloads the archive and `SHA256SUMS` and verifies the checksum (if it doesn't match, it stops without touching anything);
2. it stops the service and makes a **`pre_update` backup** with the version still installed;
3. it switches to the new version and starts it, which applies the database migrations;
4. it checks that it responds on `/readyz`;
5. **if the new version doesn't start, it goes back to the previous one by itself**. If in the meantime it had changed the database, it restores the backup from step 2.

If anything else goes wrong after the stop (a full disk or a dropped SSH connection, for example), the script puts the previous version back in service. Spuntino stays stopped, with a message, only if the database has to be restored and the restore fails.

Only one update or rollback runs at a time, between panel and terminal too: the second one stops at once with a message and changes nothing.

A version older than the installed one is refused. To go back use the [rollback](#rollback). If you must install it anyway, add `--allow-downgrade`: the database is **not** taken back.

The notes of each release say whether the migrations are compatible with the previous version.

## How updating from the panel works {#panel}

The app runs as the `spuntino` user and cannot become root. The button only creates an empty file, `/var/lib/spuntino/update/request`. A systemd unit, `spuntino-update.path`, sees it and starts `spuntino-update.service`, which runs as root and launches `deploy/update-runner.sh`:

1. it deletes the request and ignores its contents;
2. it runs `update.sh` with no arguments, meaning the latest published release;
3. it writes the result and the last lines of the output to `/var/lib/spuntino-update/` (owned by root, readable by the `spuntino` group), where the page reads them.

The units are installed by `install.sh` and `update.sh`. Anyone updating from 1.1 or earlier does it with the old `update.sh`, which doesn't know about them: after the update run `sudo /opt/spuntino/current/deploy/update.sh` again. It finds the version already installed and adds the service.

### Turning off updates from the panel

To turn off updating from the panel, for later updates too (careful: `update.sh` also installs any new version there is):

```sh
sudo touch /etc/spuntino/no-panel-update
sudo /opt/spuntino/current/deploy/update.sh
```

The Updates page goes back to showing the terminal command. To turn it back on, delete the file and run `update.sh` again.

## Rollback {#rollback}

To go back to the previous version (it must still be in `/opt/spuntino/releases`):

```sh
sudo /opt/spuntino/current/deploy/rollback.sh            # the version you had updated from
sudo /opt/spuntino/current/deploy/rollback.sh v1.1.0     # a specific version
```

Repeating the command goes even further back: earlier rollbacks do not count as updates. To redo the last step forward use `update.sh` with the version number.

::: warning Warning
If the current version had added migrations, the database goes back to the state of the `pre_update` backup made before that update. **Anything saved after the update is lost**, and the script asks for confirmation.
:::

If the backup is missing, the script stops. In that case choose a backup yourself from `sudo spuntino backup list` and restore it with `sudo spuntino backup restore /var/backups/spuntino/FILE` after the rollback, or from the app in **Administration → Backups**.
