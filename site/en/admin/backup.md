---
title: Backups
description: Encrypted backups of database and photos, manual and automatic, and how to open them by hand.
---

# Backups

This page explains to administrators how to make, schedule, download and open Spuntino backups.

A backup is a single encrypted file (`.tar.age`) with the database and all the photos. It is encrypted with a key derived from `APP_SECRET_KEY`.

::: danger Danger
**Keep `APP_SECRET_KEY` off the server**, for example in your password manager. Without that key the backups cannot be opened, and 2FA, the NAS and SMTP server passwords and the cloud configurations become unreadable.
:::

<Shot name="backup" alt="Backups page with the manual backup button, the automatic schedule and the history" wide />

## Back up now

**Run a backup now** makes a backup straight away. Only one at a time: if a backup or a restore is already running, Spuntino tells you.

## Automatic backups

- Frequency is every day or every week (with the day), at the time you set in server time.
- **Backups to keep:** how many successful backups to keep, on the server and on each destination ([NAS](/en/admin/nas) and [cloud](/en/admin/cloud)); older ones are deleted automatically. The default is 7. The [safety backups](/en/admin/restore) made before a restore do not count: the last 3 are kept, on the server only.
- The server makes them even when nobody is using the app.
- If an automatic backup fails, the server tries again after 15 minutes and then after an hour. If the third attempt fails too, the administrators get an email; the same happens when a copy on the NAS or in the cloud fails. This needs [email sending](/en/admin/email) turned on and a confirmed address.
- Before starting, Spuntino checks the space: if the disk does not have enough, the backup stops at once instead of filling it.

## History

Each backup is listed with date, type (manual, automatic, before a restore, before an update), outcome, size and copies on the NAS and in the cloud.

- **Download** saves the encrypted file to your computer: it is a good third copy, off-site.
- **Test** opens the backup as a restore would and checks that it is complete, without changing anything. If the file is no longer on the server it uses a copy on the NAS or in the cloud. Do it from time to time.
- **Retry copy** appears when a copy failed, and makes it again without creating another backup.
- A failed backup shows the reason, for example a full disk or a program missing on the server.

To go back to a backup see [Restore](/en/admin/restore).

## Before every update

The `update.sh` script makes a backup on its own, with the version still installed. The copies on the NAS and in the cloud start later, once Spuntino is running again, so the app is off for less time: for a moment the History shows them as **waiting**.

## Opening a downloaded backup by hand

Only if you need to, for example to recover a photo.

```sh
(umask 077; sudo spuntino backup identity > chiave.txt)   # the secret key: treat it like APP_SECRET_KEY
mkdir -m 700 estratto
age -d -i chiave.txt spuntino-YYYYMMDD-hhmmss-manual.tar.age | tar -x -C estratto
shred -u chiave.txt
```

`umask 077` and `mkdir -m 700` keep other users of the computer from reading the key and the data. When you are done, delete the `estratto` folder. In the `estratto` folder you find `manifest.json`, `db.dump` (`pg_dump` format) and the `uploads/` folder.
