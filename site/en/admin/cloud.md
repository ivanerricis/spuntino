---
title: Copies in the cloud
description: Copy backups to Google Drive, OneDrive, Dropbox or Cloudflare R2 with rclone.
---

# Copies in the cloud

This page explains to administrators how to add a cloud destination for [backups](/en/admin/backup). Every backup can also be copied to **Google Drive**, **OneDrive**, **Dropbox** or **Cloudflare R2** (and other S3-compatible services), so that a copy stays off-site. It can be used together with a [NAS](/en/admin/nas).

## In short

On your computer you connect the account with `rclone config`, copy the block of text it produces and paste it into the panel.

1. [Install rclone](#rclone) on your computer.
2. Connect the account and copy the block: [Google Drive](#google-drive), [OneDrive](#onedrive) or [Dropbox](#dropbox). [Cloudflare R2](#cloudflare-r2) does not need rclone: you write the block by hand.
3. [Paste the block into the panel](#panel), test the connection and save.
4. When the test succeeds, [remove the connection from your computer](#rclone) with `rclone config delete <name>` (not needed for R2).

## How it works

- After each backup Spuntino copies the archive to the cloud with [rclone](https://rclone.org), then checks the copy (size and, if the service provides it, checksum).
- The archive is **already encrypted** with age before it leaves the server: the provider only sees unreadable data.
- The **Backups to keep** number also applies to the cloud: older ones are deleted.
- If the file is no longer on the server, download and restore use the copy in the cloud (in the history: **Only in the copies**).
- A failed copy **does not make the backup fail**: the error appears in the history and in the Overview.

## Installing rclone on your computer {#rclone}

You run `rclone config` on any computer with a browser, **not on the server** (the server already has rclone: Spuntino installs it).

| System | How |
|---|---|
| Windows | `winget install Rclone.Rclone`, then close and reopen PowerShell |
| macOS | `brew install rclone` |
| Linux | your distribution's package, for example `sudo apt install rclone`, or [rclone.org](https://rclone.org/install/) |

When **Test the connection** in the panel succeeds, remove the connection from your computer with `rclone config delete <name>` (for example `drive`): the rclone configuration file contains the same keys and uninstalling usually does not delete it. Then you can uninstall rclone.

In the questions below type the **value** shown (for example `drive`), not the menu number: the numbers change from one version to another. The questions may vary a little: if one that is not listed appears, press Enter for the default value.

For Cloudflare R2 you do not need rclone on your computer: you write the block by hand.

## Google Drive {#google-drive}

### First: create your own client ID

rclone's shared client ID is being retired and stops working during 2026, so you need your own. It is free. Google's menu names change: if in doubt see the [rclone guide](https://rclone.org/drive/#making-your-own-client-id).

1. Open [console.cloud.google.com](https://console.cloud.google.com) with your Google account and create a project (for example `spuntino`).
2. Under **APIs & Services → Library** search for **Google Drive API** and press **Enable**.
3. Set up the consent screen (**Google Auth Platform**): app name, your email, audience **External**.
4. Under **Data Access** add the scope `https://www.googleapis.com/auth/drive.file`.
5. Under **Clients** create a client of type **Desktop app**. Note down **Client ID** and **client secret**.
6. Under **Audience** press **Publish app**. Google may first ask for a home page address and a privacy policy address.

::: warning Warning
If the app stays in **Testing**, access expires after 7 days.
:::

### Then: connect the account

1. Run `rclone config`.
2. `n` (new remote).
3. **name:** `drive`.
4. **Storage:** `drive`.
5. **client_id** and **client_secret:** the ones you just created.
6. **scope:** `drive.file`. This way rclone sees **only the files it created**, not the rest of your Drive.
7. **service_account_file:** empty (and, if asked, **root_folder_id** too).
8. **Edit advanced config?** `n`.
9. **Use web browser to automatically authenticate?** `y`. The browser opens: sign in and allow. If Google warns that the app is not verified, it is yours: open the advanced settings and continue.
10. **Configure this as a Shared Drive?** `n`.
11. Confirm with `y`, then `q` to quit.
12. Run `rclone config show drive` and copy the whole block, starting from `[drive]`.

::: warning Warning
With `drive.file`, do not create the folder by hand: Spuntino would not see it. Let Spuntino create it. For the same reason, if you change client ID, the copies made with the old one are no longer visible to Spuntino.
:::

## OneDrive {#onedrive}

1. Run `rclone config`.
2. `n`, **name:** `onedrive`, **Storage:** `onedrive`.
3. **client_id** and **client_secret:** empty.
4. **region** (if asked): `global`. **tenant** (if asked): empty.
5. **Edit advanced config?** `n`.
6. **Use web browser to automatically authenticate?** `y`, then sign in and allow.
7. Choose **OneDrive Personal or Business**, then the drive to use and confirm with `y`.
8. Confirm the remote with `y`, then `q`.
9. Run `rclone config show onedrive` and copy the whole block, starting from `[onedrive]`.

## Dropbox {#dropbox}

1. Run `rclone config`.
2. `n`, **name:** `dropbox`, **Storage:** `dropbox`.
3. **client_id** and **client_secret** (or **app_key** and **app_secret**): empty.
4. **Edit advanced config?** (if asked): `n`.
5. **Use web browser to automatically authenticate?** `y`, then sign in and allow.
6. Confirm with `y`, then `q`.
7. Run `rclone config show dropbox` and copy the whole block, starting from `[dropbox]`.

## Cloudflare R2 {#cloudflare-r2}

R2 asks you to activate it with a payment method, **even to use only the free tier**. The free tier is about 10 GB a month, with no charge for outgoing traffic. Limits and prices change: check them on the [Cloudflare pricing page](https://developers.cloudflare.com/r2/pricing/).

1. In the Cloudflare dashboard open **R2** and activate it.
2. Create a bucket, for example `spuntino-backup`.
3. On the R2 page, next to **API Tokens**, press **Manage** (in earlier versions **Manage R2 API Tokens**) and create a token:
   - permission **Object Read & Write**;
   - limited **to that bucket only**.
4. Note down **Access Key ID**, **Secret Access Key** (shown only once) and the S3 endpoint `https://<account-id>.r2.cloudflarestorage.com`.
5. Write the block by hand, with your values:

```ini
[r2]
type = s3
provider = Cloudflare
access_key_id = <access key id>
secret_access_key = <secret access key>
region = auto
endpoint = https://<account-id>.r2.cloudflarestorage.com
acl = private
no_check_bucket = true
```

If the bucket is in the European jurisdiction, use the endpoint Cloudflare shows you (it contains `.eu.`). The bucket must already exist: Spuntino does not create it.

## In the panel {#panel}

1. Open **Settings → Administration → Backups** and press **Add a destination**.
2. Choose **Cloud**.
3. **Name:** for example `Home Drive`.
4. **rclone configuration:** paste the block. The recognised service appears below.
5. **Folder:**

   | Service | What to type | Example |
   |---|---|---|
   | Google Drive, OneDrive, Dropbox | The name of a folder; it is created if missing | `spuntino-backup` |
   | Cloudflare R2 and other S3 | First the bucket, then the folder if any | `spuntino-backup` or `spuntino-backup/casa` |

   Letters without accents, numbers, spaces, full stop, hyphen and underscore are allowed, with `/` between folders. Each name starts with a letter or a number.
6. **Test the connection:** writes and deletes a test file.
7. **Save.** It may ask you to confirm your password and code again.

### Rules for the configuration

- **One section only**, including the line with the name in square brackets.
- Only the types `drive`, `onedrive`, `dropbox` and `s3`.
- Lines that change where the keys are sent are not allowed: `auth_url`, `token_url`, `tenant_url`, `download_url`, `sts_endpoint`, `ibm_iam_endpoint`, and service account credentials that point outside Google. Empty ones are fine. The S3 `endpoint` is still allowed. This also applies to configurations already saved: the copy fails with `cloud_config` until you paste a block without those lines. If a OneDrive Business setup had added them, removing them is not enough: run `rclone config` again as described in [OneDrive](#onedrive).
- It is stored **encrypted** and never shown again. Leave the field empty to keep it; to change it, paste a new one.

::: warning Warning
The block contains the keys to your account: treat it like a password. Do not send it in a message and, after pasting it, do not leave it in files on your computer.
:::

Deleting the destination stops future copies; the files already in the cloud stay where they are.

## Troubleshooting

| Message | Cause and fix |
|---|---|
| The service refused access (`cloud_auth`) | Token expired or revoked, or wrong keys. Run `rclone config` again (for R2 create a new token) and paste the block again |
| The bucket or folder does not exist, or permission is missing (`cloud_path`) | Check the bucket name and that the R2 token applies to that bucket, with write access |
| The cloud storage is full (`cloud_quota`) | Free up space or lower **Backups to keep** |
| The service does not support the operation (`cloud_unsupported`) | Update Spuntino. With 1.13.0 and earlier, for R2 add `no_head = true` at the end of the block |
| A file with the same name is already on the cloud (`cloud_exists`) | Two servers use the same folder: give each its own |
| Cause not recognised | The details are in the log: `sudo journalctl -u spuntino --since today` |
| The rclone configuration is not accepted (`cloud_config`) | Paste the whole block again, with one section only |
| The destination does not answer, or timed out | Check that the server can reach the Internet, then try again |
| A program is missing on the server | `sudo apt install rclone`, then `sudo spuntino doctor` |

## Access expiry

- **OneDrive and Dropbox** renew their own token: Spuntino saves the renewed one by itself. OneDrive lets it expire after 90 days without use, for example if copies stay switched off for a long time.
- **Google Drive:** the token stays valid until you revoke it. With an app left in **Testing** it expires after 7 days.
- **Cloudflare R2:** the keys are valid until you delete the token, or until the expiry date if you set one.

## Space needed

You need roughly the size of one backup multiplied by **Backups to keep**. You can see the size in the history.
