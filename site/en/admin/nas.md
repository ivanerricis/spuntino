---
title: Copies on a NAS
description: Copy every backup to one or more NAS devices with an SMB shared folder.
---

# Copies on a NAS

This page explains to administrators how to copy [backups](/en/admin/backup) to a NAS, to have a copy off the server.

Every backup can be copied, and read back to check it, to one or more NAS devices with an SMB shared folder (Synology, QNAP, TrueNAS, Windows…). It can be used together with the [cloud](/en/admin/cloud).

## Adding a NAS

Press **Add a destination**, then choose **NAS** and fill in:

- **Server:** name or IP address of the NAS, for example `nas.local` or `192.168.1.20`;
- **Shared folder:** the name of the share, without slashes;
- **Path in the folder:** optional, for example `backup/spuntino`; missing folders are created;
- **Domain or workgroup:** usually empty;
- **User** and **Password:** use a NAS user dedicated to Spuntino, with permissions on that folder only.

The password is stored encrypted (AES-256-GCM) and never shown. If you change server, folder or user, you have to type it again.

## Testing the connection

**Test the connection** writes, reads back and deletes a test file. If it fails, the message gives the reason: NAS off or unreachable, user or password rejected, folder or path that does not exist.

## How many copies are kept

The **Backups to keep** number also applies to each active NAS: older ones are deleted both from the server and from the NAS. If the NAS is unreachable, its old copies stay until the next time.

## If the file is no longer on the server

In the history the backup appears as **Only in the copies** and can still be [restored](/en/admin/restore): Spuntino fetches it back from the NAS.

## Deleting a NAS

Deleting a NAS stops future copies; the files already on the NAS stay where they are.
