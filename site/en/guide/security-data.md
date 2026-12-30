---
title: Security and your data
description: 2FA, password, signed-in devices, email, exporting your data and deleting your account.
---

# Security and your data

This page shows how to keep your account safe and how to download or delete your data.

## Account security

In **Settings → Security** you find:

- **2FA:** turn it on, turn it off (administrators cannot), change phone and create new recovery codes;
- **Password:** change it. Your other devices are signed out;
- **Signed-in devices:** where you have signed in and when you last used Spuntino. You can close one session or **Sign out of all other devices**.

Before closing sessions, creating new recovery codes or turning off 2FA, Spuntino asks you to confirm.

::: warning Warning
If you see a device you do not recognise, close its session and change your password straight away.
:::

## Email notices

With email turned on and a confirmed address, Spuntino tells you when your password changes (also when an administrator resets it), when your email changes (it writes to both the old and the new address) and when two-step verification is turned on, turned off, moved to another phone or reset. If it was not you, follow the advice in the message.

## Email

You change your email from your profile: we ask you to confirm your password and code again, even if the previous address is not confirmed yet. With email turned on, the new address only counts once you have opened the confirmation link; until then the old one keeps working. If you change or reset your password before opening the link, the request is cancelled: change the email again.

## What stays on the device

Only if you turn on [Read offline](./install-app#without-a-connection): your places with notes, visits and small photos, and for shared lists the name, the people (without profile photos), the details of the places and the name of who added them, even after they have left the list. Nothing of what others think is saved: no ratings, no reviews, no photos, nor where they have been. Receipts and full-size photos are never there.

The copy is deleted when you sign out, when you turn the option off, and after 30 days without reaching the server.

## Your data

In **Profile → Your account**:

- **Photos and receipts:** how much space they take, including those of places in the trash. If the administrator set a limit you see that too; when it is used up you cannot upload more photos, but everything else works.
- **Export my data:** you download a JSON file with your profile, email, places, visits (with ratings, reviews and spending) and categories.
- **Export with photos and receipts:** you download a ZIP archive with the same file (`dati.json`) and the images, in one folder per place.
- **Delete my account:** you are signed out of all devices immediately. After 30 days the account is deleted along with places, visits, photos and receipts. To cancel before then, ask an administrator.

Administrators cannot read your password: it is stored only in a non-reversible form.
