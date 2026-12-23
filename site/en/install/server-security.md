---
title: Server security
description: "Key-only SSH, fail2ban and the service sandbox: what to complete by hand on the server."
---

# Server security

The installation script covers the firewall, the clock and security updates. A couple of things are left to do by hand: the script doesn't touch them because a mistake could lock you out of the server. For whoever looks after the server.

## SSH with a key only, and no root

First of all, check that you can get in with your key (`ssh-copy-id user@server` from your computer, then a new login). Then create `/etc/ssh/sshd_config.d/10-spuntino.conf`:

```ini
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin no
```

::: warning Warning
Apply with `sudo systemctl reload ssh`, **keeping your current session open** until a new login with the key works.
:::

## fail2ban

**Optional:** `fail2ban` on SSH (`sudo apt install fail2ban`), useful if SSH can be reached from outside your home.

## Service sandbox

The service runs in a systemd sandbox: unprivileged user, read-only system files, writing only in the data folders, no capabilities. Check it with `systemd-analyze security spuntino`.
