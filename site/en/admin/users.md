---
title: Users
description: Create accounts, change roles, reset passwords and 2FA, disable and delete users.
---

# Users

This page covers how an administrator creates and manages accounts. There is no public sign-up: accounts are created only here.

## Creating a user

Press **New user**, then:

1. choose the username (3-32 characters: lowercase letters, digits, dot, dash, underscore) and the role. You can also add their email (optional): it is saved without confirmation;
2. Spuntino shows a **temporary password only once**: give it to the user safely (in person, or in a message you then delete), never together with the username in the same public channel. It works for **7 days**: once expired, the user list says so and you can use **Reset password**;
3. at first sign-in the user chooses their own password and, if you did not enter it, adds their email; administrators must also turn on 2FA.

## Actions on an account

| Action | What happens |
|---|---|
| **Make administrator / Make regular user** | Changes the role and signs out all of the user's devices |
| **Disable / Enable** | The user can no longer sign in; their data stays |
| **Reset password** | The current password stops working, the user gets a new temporary password, all devices are signed out |
| **Reset 2FA** | Removes the authenticator app and recovery codes, signs out all devices. You must give a **Reason** (e.g. "lost phone"), which goes into the log. At the next sign-in the user sets up 2FA again (mandatory for admins) |
| **Delete account** | The account is disabled right away and **deleted with all its data after 30 days**. Until then there is **Cancel deletion**: the account goes back to how it was, so a disabled one stays disabled |
| **Space for photos and receipts** | Shows the space used and lets you set a limit in MB. Empty (the default) = no limit. A limit below what is already used deletes nothing, it only blocks new uploads |
| **View places** | Read only; every view stays in the activity log |

::: warning Warning
Before resetting a password or 2FA, make sure it really is the user who is asking: someone stealing an account usually tries exactly this.
:::

## Forgotten password

With [email turned on](/en/admin/email), users can reset it themselves. You can always do it with **Reset password**.
