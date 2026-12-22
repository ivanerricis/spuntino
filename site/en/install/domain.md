---
title: Changing domain
description: "Change Spuntino's domain from the configuration: DNS, proxy, app and effects on users."
---

# Changing domain

How to move Spuntino to a new domain and what changes for users. For whoever looks after the server.

The domain is changed **only from the configuration**. A screen in the app that changes the domain would risk locking everyone out in case of a mistake, and the domain depends on DNS and proxy anyway.

## Steps

1. **DNS:** create the record for the new domain: `A`/`AAAA`. With the tunnel created by the script: `sudo cloudflared tunnel login`, then `sudo cloudflared tunnel route dns <ID> new-domain` (the ID is in `/etc/cloudflared/config.yml`), change `hostname` in the same file, `sudo systemctl restart cloudflared` and finally `sudo rm /root/.cloudflared/cert.pem`.
2. **Proxy:** in `/etc/caddy/Caddyfile` replace the name (`sudo systemctl reload caddy`), or change `server_name` and the certificate in Nginx. With Cloudflare the certificate is automatic.
3. **App:** change `APP_BASE_URL` in `/etc/spuntino/app.env` and restart (`sudo systemctl restart spuntino`). Allowed origins, absolute links and headers all derive from it.
4. Optional: a 301 redirect from the old domain to the new one for a transition period.

## Effects on users

- **everyone has to sign in again**: cookies are tied to the domain;
- **the app installed on the phone must be reinstalled** from the new domain, and the old one removed;
- **two-step verification keeps working**: only the label changes in the authenticator app.

## Final check

Sign-in, two-step verification, installing and updating the app on the phone, `https://new-domain/readyz`.
