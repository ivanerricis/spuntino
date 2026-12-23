---
title: Categories and log
description: Manage the shared categories and read the activity log of the last 90 days.
---

# Categories and log

This page explains how an administrator manages the categories everyone sees and what the activity log contains.

## Shared categories

In **Settings → Shared categories** you manage the categories everyone sees:

- main categories (for example Food) and the categories inside them;
- name in Italian and, if you like, in English (empty = the Italian one is shown);
- icon and order in the menus;
- **Archive:** the category stays on the places that have it, but can no longer be chosen for new ones;
- **Move places:** moves all the places, from every user, to another category;
- **Delete:** only when it no longer contains places, and it disappears for everyone. This cannot be undone.

Users can create their own categories inside the shared ones: only they can see those.

## Activity log

Sign-ins and sensitive operations of the last **90 days**: who, what, on whom, when, with what result and from which network.

- You can filter by user, type (**Sign-in and security**, **User management**, **Categories**, **Maps**, **Views**, **Backups**, **Updates**, **More places**, **Email**) and result (**Succeeded**, **Denied**, **Error**).
- The **network** is the shortened IP address (for example `203.0.113.0/24`): enough to spot repeated attempts without keeping the exact IP.
- Operations run from the server ([`spuntino` commands](/en/admin/commands), automatic backups) appear as **System**.
- For email the log records: email added, email confirmed, reset request, password reset by email, email settings changed, test email.
- Failed sign-ins with usernames or emails that do not exist share a limit of 50 every 10 minutes; those on real accounts are always recorded.
- The log never contains passwords, 2FA codes, tokens, NAS or SMTP server passwords or cloud configurations.

### What to look for

**Sign-in locked** (one entry per lock, not one per refused request) or many **Wrong 2FA code** entries for the same user, a **2FA reset** or **Password reset** you do not remember doing, unexpected **Places viewed by an admin**.
