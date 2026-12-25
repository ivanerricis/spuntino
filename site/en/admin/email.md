---
title: Email (SMTP)
description: Connect Spuntino to an SMTP service to confirm email addresses and recover passwords.
---

# Email (SMTP)

This page tells administrators how to turn on email sending. Spuntino uses email to confirm addresses, for **Forgot your password?** and for security notices (password, email or 2FA changes). It has no mail server of its own: it relies on an SMTP service of your choice. Any SMTP service will do.

**Without SMTP** the app works all the same: users save their email without confirmation and, if they forget their password, ask the administrator.

## Setting it up

Go to **Settings → Administration → Email**:

- **Email sending on:** turns sending on or off. When off, the values stay saved;
- **Server:** the name of the SMTP server;
- **Security** and **Port:** STARTTLS (587), TLS (465) or none. Without encryption, user, password and links travel in clear text: use it only on a trusted local network;
- **User** and **Password:** those of the SMTP service. The password is stored encrypted (AES-256-GCM) and is never shown. Leave the field empty to keep the stored one. If you change **Server** you must type it again, so it is never sent to a different server;
- **Sender address** and **Sender name:** the address and name recipients see.

Saving and sending the test email ask you to confirm password and code again.

::: warning Warning
Addresses saved before SMTP was turned on, or entered by you when creating the user, stay unconfirmed: until the user confirms them, password reset by email does not work for them.
:::

## Test email

To use **Send test email**: save the settings first, then type an address and send. The test uses the saved values. If it fails, read the error message. If it says it was sent but you do not see it, check the spam folder.

Links in emails use Spuntino's public address (`APP_BASE_URL`): check that it is the right one.

## Staying out of spam

So that emails do not end up in spam:

- use a sender on a domain of your own, for example `noreply@<domain>`;
- add the **SPF** and **DKIM** records given by the service to the domain's DNS;
- do not run your own mail server at home: residential IP addresses almost always end up in spam.

## Examples of free services

Limits and terms change: check them on the provider's site.

### Brevo

- server `smtp-relay.brevo.com`, port 587, STARTTLS;
- user: the SMTP login shown by Brevo;
- password: an SMTP key created under **SMTP & API**;
- verify your domain with the DNS records Brevo gives you (for example on Cloudflare, with the proxy off);
- create a sender, for example `noreply@<domain>`.

### Gmail

- server `smtp.gmail.com`, port 587, STARTTLS;
- user: your Gmail address;
- password: an **app password** (it requires two-step verification on the Google account), not the account password.

### Your own mailbox

Use the SMTP details given by your provider.
