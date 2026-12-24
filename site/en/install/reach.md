---
title: Reaching the app
description: "Caddy, Cloudflare Tunnel, local network only or Nginx: choose how to reach Spuntino."
---

# Reaching the app

Here you choose how the app will be reached, before installing it. `install.sh` asks you, or you say it with an option. For whoever looks after the server.

| Method | When to choose it | `install.sh` options |
|---|---|---|
| **Caddy with open ports** (recommended) | You have a public IP and can open ports 80 and 443 on the router | none (default) |
| **Cloudflare Tunnel** | The domain is on Cloudflare, or your provider uses CGNAT and incoming ports don't work | `--cloudflare-tunnel` (tunnel and DNS created by the script) |
| **Local network only** | No access from outside (or only through a VPN, e.g. WireGuard or Tailscale) | see [Local network only](#local-network) |
| **Nginx** | You already have Nginx on the server | `--proxy none` |

No line of code depends on Cloudflare or Caddy: only `TRUST_PROXY` in `app.env` changes.

## Caddy with open ports {#caddy}

1. **DNS:** create an `A` record (and `AAAA` if you have IPv6) for the domain pointing to your home's public IP. With a changing IP you need DDNS.
2. **Router:** forward ports 80 and 443 (TCP) to the VM's IP.
3. [Install](/en/install/install). Caddy gets and renews the Let's Encrypt certificate by itself and redirects HTTP to HTTPS.

Port 80 stays open: it is needed for the certificate and for the redirect.

## Cloudflare Tunnel {#cloudflare-tunnel}

No open ports on the router: traffic arrives through the tunnel, which starts from the VM. Cloudflare also handles the certificate.

**All you need:** the domain added to your Cloudflare account (with Cloudflare's nameservers). Do **not** create the DNS record: the script creates it.

1. Run [`install.sh`](/en/install/install) and at the question "Come si raggiunge Spuntino da fuori?" (how is Spuntino reached from outside?) choose **1) Cloudflare Tunnel**. Without questions: `--cloudflare-tunnel`.
2. The script installs `cloudflared` and shows a link: open it in your computer's browser, sign in to Cloudflare and choose the domain. The script carries on by itself.
3. It creates the `spuntino-<dominio>` tunnel (`<dominio>` is your domain), the domain's DNS record pointing to the tunnel and the `cloudflared` service, then checks that `https://your-domain` responds.

What stays on the server: `/etc/cloudflared/config.yml` and the credentials of that tunnel only (`/etc/cloudflared/<ID>.json`, readable by root only). The account authorisation, which would allow creating tunnels and records on the whole domain, is deleted right after use.

If the script stops before the end, run `install.sh` again: it picks up where needed, also when the tunnel is configured but the service does not start. A `config.yml` written by you or for another domain is not touched.

::: warning Warning
If the name already has an A, AAAA or CNAME record, the script stops without touching it: delete it in the Cloudflare DNS panel and run `install.sh` again (the tunnel already created is reused).
:::

**Tunnel created by hand:** install with `--cloudflare` (the app listens on `127.0.0.1:3000`, without Caddy) and configure `cloudflared` yourself. There is a commented example in [`deploy/examples/cloudflared.yml`](https://github.com/ivanerricis/spuntino/blob/main/deploy/examples/cloudflared.yml).

Optional: Cloudflare Access as an extra access layer.

::: warning
With the tunnel, **do not put Caddy in front of the app**: Caddy passes on the `CF-Connecting-IP` header written by whoever connects, who can then forge their address and get round the attempt limits. `install.sh` refuses `--cloudflare` together with `--proxy caddy`, and also Caddy on a server that already has `TRUST_PROXY=cloudflare`.

If your server is already set up this way (`sudo spuntino doctor` reports **proxy davanti all'app**):

- **You use the tunnel:** point it to `http://127.0.0.1:3000` (in `/etc/cloudflared/config.yml`), then `sudo systemctl restart cloudflared` and `sudo systemctl disable --now caddy`. If you manage the tunnel from the Cloudflare dashboard, change the service address there, then disable Caddy.
- **You do not use the tunnel** (connections reach Caddy directly): write `TRUST_PROXY=loopback` in `/etc/spuntino/app.env`, then `sudo systemctl restart spuntino`.
:::

## Local network only {#local-network}

There are two ways to have HTTPS without exposing the app:

- **(a) Recommended:** a real domain pointing to the VM's **private** IP, with a Let's Encrypt certificate obtained with the **DNS-01 challenge**. The certificate is valid everywhere and nothing needs installing on phones. It needs a Caddy build with your DNS provider's plugin: example in [`deploy/examples/Caddyfile`](https://github.com/ivanerricis/spuntino/blob/main/deploy/examples/Caddyfile). Install with `--proxy none`, then configure Caddy by hand.
- **(b)** `--tls internal`: Caddy uses its own certificate authority, and its root certificate must be installed and trusted on **every** device. On iPhone and Android this is fiddly.

## Nginx {#nginx}

Install with `--proxy none`, then follow the example in [`deploy/examples/nginx.conf`](https://github.com/ivanerricis/spuntino/blob/main/deploy/examples/nginx.conf) (certificate with `certbot`).

Two important rules, already in the example:

- `Host` and `Origin` must reach the app **unchanged**: the app compares `Origin` with `APP_BASE_URL` and rejects requests that don't match;
- `X-Forwarded-For` must be **replaced** with the client's address, not appended to.
