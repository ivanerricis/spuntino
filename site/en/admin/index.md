---
title: Overview
description: What a Spuntino administrator can do, the rules for admins and the Overview screen.
---

# Overview

This section explains the screens under **Settings → Administration** and what to do from the server when the app is not enough. It is for whoever administers a Spuntino instance. To install and update Spuntino see [Installation](/en/install/); for everyday features see [Using Spuntino](/en/guide/first-access).

## What an administrator can do

- Create accounts, change roles, disable, reset passwords and 2FA, delete accounts.
- Manage the shared categories.
- View a user's places, read only (every view stays in the log).
- Read the activity log, configure maps, email and backups, restore a backup.
- Update Spuntino to the latest published version, right away or at a scheduled time.

What they **cannot** do:

- read users' passwords: they are stored only as Argon2id hashes;
- read the NAS and SMTP server passwords and the cloud configurations once saved: they are encrypted and never go back to the browser;
- sign in to another user's account: there is no impersonation;
- edit other people's places.

## Rules for administrators

- **two-step verification is mandatory** and cannot be turned off;
- sensitive actions (roles, resets, account deletion, backups, restore, NAS and cloud, maps, email, update) ask you to confirm password and code again; the confirmation lasts 10 minutes. Changes to the common categories do not ask for it;
- there must always be **at least one active administrator**: you cannot remove the role from, disable or delete the last one;
- you manage your own account from **Settings → Security**, not from the Users page.

The session lasts as long as users' sessions: 14 days from last use, 30 at most.

## The Overview page

The **Overview** page shows the state of the instance at a glance:

- active users, administrators, disabled and being deleted;
- users **without 2FA**;
- places, photos and space used;
- failed sign-ins in the last 24 hours;
- entries in the activity log.

### Warnings

Warnings appear here too:

- **the last backup failed**, or was not copied to the NAS or the cloud: open [Backups](/en/admin/backup) and read the reason;
- **Update available**: there is a new version on GitHub. The **What's new** link opens the release notes, **Open updates** takes you to the page where you can [install it](/en/admin/updates).

The check only reads the latest release published on GitHub, once a day, without sending any data about the instance. Turn it off with `UPDATE_CHECK_REPO=off` in `/etc/spuntino/app.env`.
