---
title: Emergencies and checks
description: What to do if you lose access or suspect a break-in, and the recommended regular checks.
---

# Emergencies and checks

This page helps administrators when something goes wrong and suggests the checks to make regularly.

## A user has lost their phone and recovery codes

Check that it really is them, then **Users → the user → Reset 2FA**, with a reason.

## You have forgotten your password

With [email turned on](/en/admin/email) and a confirmed address, use **Forgot your password?**. Otherwise, if there is another administrator, ask them to reset it. If you are on your own, on the server:

```sh
sudo spuntino admin reset-password <your-username>
```

## You are the only administrator and have lost your phone and recovery codes

From the server create a second administrator, sign in with it and reset the 2FA of your account:

```sh
sudo spuntino admin create soccorso
```

Then, if you no longer need it, delete the `soccorso` account or remove its role.

::: tip Tip
Keep **two administrators** from the start, and the recovery codes in your password manager.
:::

## You think an admin account has been compromised

1. From another admin: **Reset password** and **Reset 2FA** (they sign out all devices), or **Disable**.
2. Check the [Activity log](/en/admin/categories-log): what that account did, and from which network.
3. If it touched backups or destinations, change the NAS user's password on the NAS itself and update it in Spuntino. For the cloud, revoke rclone's access (or delete the R2 token) and paste a new configuration.
4. If you fear the server was read too (not only the app), consider `APP_SECRET_KEY` compromised: ask for help by opening a private report (see [Reporting a vulnerability](/en/security/report)).

## The app does not answer

On the server:

```sh
sudo spuntino doctor
systemctl status spuntino
journalctl -u spuntino -n 100
```

More cases in [Troubleshooting](/en/install/troubleshooting).

## Recommended regular checks

- **Every week:** the [Overview](/en/admin/) shows no backup warnings; the users without 2FA are the ones you expect.
- **Every month:** take a look at the Activity log; download a backup and keep it away from home; install Spuntino [updates](/en/admin/updates).
- **Twice a year:** a [restore](/en/admin/restore) test on a test machine; check that the `APP_SECRET_KEY` saved in your password manager is still the right one (compare it with `/etc/spuntino/app.env`).
