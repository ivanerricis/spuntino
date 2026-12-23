---
title: Restore
description: Take database and photos back to a backup, also from a file or onto a new server.
---

# Restore

This page explains to administrators how to restore a [backup](/en/admin/backup), from the panel or from the server.

**Restore** takes the database and the photos **back to how they were when the backup was made**.

## Before you confirm

::: warning Warning
- Everything added or changed since then **is lost**.
- Accounts, passwords and 2FA go back to how they were: anyone created later can no longer sign in. Recovery codes used after the backup work again too.
:::

You should also know that:

- before restoring, Spuntino makes a **safety backup** of the current state on its own;
- during the restore the app shows **Maintenance in progress** to everyone;
- at the end **everyone**, you included, has to sign in again;
- links received by email (new password, address confirmation) stop working: ask for new ones;
- the [activity log](/en/admin/categories-log) does not go back: entries written after the backup stay.

## Confirming

To confirm, type **RIPRISTINA** (Italian for "restore"). If restoring the database fails, the database is not changed. If a later step fails instead, the page says so: sign in and check, and if something is wrong restore the safety backup made just before.

If the copy on the server is damaged, the one on the [NAS](/en/admin/nas) or in the [cloud](/en/admin/cloud) is used, leaving the damaged file as it is.

A backup made with a newer version of Spuntino is rejected: [update the app first](/en/admin/updates).

## Restoring from a file

For example on a new server, or with a copy taken from the [NAS](/en/admin/nas) or from the [cloud](/en/admin/cloud).

1. On the new server [install Spuntino](/en/install/install) and put the **same `APP_SECRET_KEY`** as the old server in `/etc/spuntino/app.env`, then `sudo systemctl restart spuntino`.
2. Copy the file to `/var/backups/spuntino/` and make it readable by the service:

   ```sh
   sudo chown spuntino:spuntino /var/backups/spuntino/FILE.tar.age
   sudo spuntino backup restore /var/backups/spuntino/FILE.tar.age
   ```

## Test restore

::: tip Tip
Now and then, for example twice a year, restore a recent backup on a test machine. It is the only way to be sure the backups really work.
:::
