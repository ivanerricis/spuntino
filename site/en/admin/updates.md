---
title: Updates
description: Check for and install new Spuntino versions from the admin panel, also at a scheduled time.
---

# Updates

This page tells administrators how to update Spuntino from the app. The screen shows the installed version, the new version if there is one with its notes, and how the last update went, with the details from the script.

<Shot name="updates" alt="Updates page with the installed version, the check for new versions and the scheduled update" wide />

## Check now {#check-now}

**Check now** (from 1.4) looks for a new version on GitHub right away. If you do not press it, Spuntino checks by itself one minute after start-up and then every 24 hours: that is why a version that has just been released may not show up at once. If GitHub does not answer, the page says so.

## Update now

**Update now** installs the latest version published on GitHub. It asks for a confirmation, then password and code. The button installs no code of its own: it only writes an empty request, and on the server a separate system service runs the same `update.sh` you would use from the terminal. So:

1. it downloads the archive and verifies the `SHA256SUMS` checksum;
2. it makes a `pre_update` backup with the version still installed;
3. it switches to the new version and checks that it answers;
4. if it does not start, it goes back to the previous one by itself.

If the server does not pick up the request within 5 minutes (service off or broken), the request is cancelled: the page says so and you can try again. If it happens again, check on the server with `sudo systemctl status spuntino-update.path`.

::: warning Warning
For a few minutes the app does not answer, for everyone.
:::

From the moment the update starts nobody can change anything, not even admins: people using the app see the "Update in progress" screen, and what they were writing stays there. At the end the app reloads by itself with the new version. If something is not saved yet it waits, and shows a notice with the **Update** button. Anyone who opens it during those minutes sees "Can't reach Spuntino. Check your connection and try again." and can try again. When the server is back, the Updates page shows the outcome.

## Scheduled update

With **Scheduled update** you choose every day or once a week, and the time (server time). At that time Spuntino checks whether there is a new version and, if there is, updates itself as with the button.

- It needs the check for new versions: with `UPDATE_CHECK_REPO=off` the schedule does not run.
- If a backup or restore is running at that moment, it waits for it to finish.
- Pick a time when nobody uses the app, away from the automatic backups.

The [activity log](/en/admin/categories-log) records the request (with who made it, or "scheduled"), the outcome and every change to the schedule.

## Update from the terminal

If the page says **Update from the terminal**, the service that carries out requests is missing on the server: this happens after an update from 1.1 or earlier. Run the command shown on the page once (see [Update and roll back](/en/install/update)): even if Spuntino is already on the latest version, it installs the service.
