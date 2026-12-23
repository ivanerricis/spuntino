---
title: Troubleshooting
description: "Certificate, outside access, sign-in, 2FA codes, service and backups: what to check."
---

# Troubleshooting

The most frequent problems of an installation and what to check. For whoever looks after the server.

| Problem | What to check |
|---|---|
| The certificate doesn't arrive | Does DNS point to the right IP? Do ports 80 and 443 reach the VM? `sudo journalctl -u caddy` |
| It can't be reached from outside your home | Your provider may use CGNAT: in that case you need the [Cloudflare Tunnel](/en/install/reach#cloudflare-tunnel) or a VPN |
| "Invalid request" at sign-in | `APP_BASE_URL` must be exactly the address you open in the browser, and the proxy must not change `Origin` |
| Two-step verification codes are rejected | Clock not synchronised: `timedatectl`, then `sudo spuntino doctor` |
| The service doesn't start | `sudo journalctl -u spuntino -n 50` and `sudo spuntino doctor`. With a wrong configuration it stays stopped: fix `app.env`, then `sudo systemctl restart spuntino` |
| Backups to the NAS fail | **Administration → Backups → Test the connection**: the message says whether it is a network, credentials or folder problem |
| Copies to the cloud fail | The same test, then the table in [Copies in the cloud](/en/admin/cloud). If the program is missing: `sudo apt install rclone` |
