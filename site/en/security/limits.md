---
title: Known limits
description: What Spuntino's countermeasures do not cover, and what you can do about it.
---

# Known limits

What Spuntino's [countermeasures](/en/security/) do not cover: read this if you install or run an instance.

- **`APP_SECRET_KEY` is on the server.** Anyone who gains root access can read the key, and therefore decrypt backups, 2FA secrets, the NAS and SMTP server passwords and the cloud configurations. Protect the server (see [Server security](/en/install/server-security)) and keep a copy of the key in your password manager.
- **There is no procedure for changing `APP_SECRET_KEY`.** If the key is exposed, the safest way is a new installation: a new server with a new key, accounts created again and 2FA set up again.
- **An administrator has a lot of power.** They can reset anyone's password and 2FA and restore backups: give the role only to people you trust and check the log.
- **Recovery by email covers only the password.** Anyone who loses their phone and recovery codes needs an administrator; if they are the last admin, access to the server is needed ([Emergencies and checks](/en/admin/emergencies)). The same applies to the password if SMTP is not configured.
- **Mail goes through an external service.** The SMTP provider sees the recipients and contents of the emails, links included. With security set to "None" they also travel unencrypted.
- **No passkeys (WebAuthn)** in this version.
- **Map tiles and address search** come from configurable external services: by default OpenStreetMap, which sees the IP of whoever is looking at the map (tiles) or of the server (search).
- The countermeasures are designed for a small private instance, not for a public service with thousands of users.

## References

The full threat model and the checklist inspired by OWASP ASVS are in [analisi.md](https://github.com/ivanerricis/spuntino/blob/main/docs/analisi.md), in the section "Sicurezza e threat model leggero" (the document is in Italian).
