---
title: Countermeasures
description: What Spuntino protects, from whom, and the countermeasures for accounts, sessions, data, backups and server.
---

# Countermeasures

How Spuntino protects accounts, data and backups: for anyone who uses or runs an instance and wants to know how it is protected. What remains uncovered is listed in [Known limits](/en/security/limits).

To report a vulnerability see [Reporting a vulnerability](/en/security/report). To secure the server see [Server security](/en/install/server-security).

## What we protect, and from whom

**To protect:**

- passwords, 2FA secrets and recovery codes;
- sessions;
- users' places, reviews, photos and profiles;
- backups, which contain everything;
- the passwords of the NAS devices and of the SMTP server, and the cloud access keys;
- email addresses and the links sent by email;
- `APP_SECRET_KEY`, the key the other encryption keys are derived from;
- the administrator role.

**From whom:**

- bots on the Internet: passwords tried in bulk, scanners;
- a signed-in user who tries to read other people's data or to become an admin;
- a compromised administrator;
- anyone who gains access to the server, the NAS, the cloud account or a backup.

## Signing in

| Risk | What Spuntino does |
|---|---|
| Passwords guessed or tried in bulk | Passwords of at least 12 characters (up to 128, no truncation, Unicode normalised with NFKC); rejected if they contain the username or are common. Optional check against Have I Been Pwned with k-anonymity: only 5 characters of the SHA-1 hash leave the server (`HIBP_ENABLED`, on by default) |
| Stolen password hashes | Argon2id (19 MiB, 2 passes, parallelism 1), recomputed at sign-in if the parameters change. Nobody, admins included, can read passwords |
| Brute force | 5 failed attempts in 10 minutes block for 10 minutes, per user and per network; 429 response with `Retry-After`. Generic error messages, even if the user does not exist |
| Stolen password | TOTP two-step verification (RFC 6238: 6 digits, 30 seconds, tolerance of ±1 step), with anti-replay and at most 5 codes per sign-in attempt. Mandatory for admins, also after another admin has reset it (users only get the reminder). 10 single-use recovery codes, stored as Argon2id hashes |
| Accounts without 2FA | Periodic reminder to users; the admin Overview shows how many there are |

## Email and password reset

| Risk | What Spuntino does |
|---|---|
| Finding out whether an account exists | "Forgot your password?" always answers in the same way |
| Guessed or reused link | Random, single-use token. The password link is valid for 30 minutes, the confirmation link for 24 hours. A new reset request cancels the previous link |
| Database read | Only the hash of each token is stored |
| Tokens in server logs | The link carries the token in the fragment of the address (`#token=…`), which the browser does not send to the server with the page request |
| Bursts of requests | Requests are rate limited |
| Session stolen before the reset | Once the new password is set, all sessions are closed |
| Compromised mailbox | 2FA stays: the code is still needed to sign in |
| Wrong address or someone else's | With SMTP on, an address added or changed by the user counts only after the confirmation link. Changing it requires the password and, with 2FA, the code. The address an administrator enters when creating the account is the exception: it works for sign-in at once, without confirmation, but receives no password reset links until it is confirmed |
| Someone else changing the password, email or 2FA | With SMTP on, the owner gets a notice at their confirmed address (on an email change, at the old one too). Temporary passwords expire after 7 days |
| Address change requested by someone who knew the old password | Changing or resetting the password discards the address waiting for confirmation, and its link stops working |

::: warning Warning
**Your mailbox matters.** For accounts with 2FA (mandatory for admins), email alone is not enough to get in. For accounts **without 2FA**, however, whoever controls the mailbox can reset the password and sign in. Turn on 2FA and protect your mailbox.
:::

## Sessions and requests

| Risk | What Spuntino does |
|---|---|
| Session theft | Random 256-bit token, stored on the server only as a hash. `__Host-` cookie with `HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/`. New token at every sign-in, after 2FA, after reconfirmation and after a password change |
| Forgotten sessions | Expiry after 14 days of inactivity and after 30 days at most. List of devices, which you can sign out one by one or all the others at once. Password change, reset, deactivation and role change sign out everything; turning on 2FA closes the other sessions |
| Sensitive actions with a stolen session | Reconfirmation with password and code (or a single-use recovery code), valid for 10 minutes, for sensitive actions (including turning on 2FA and changing the email) and for changes made by admins, except changes to the common categories |
| CSRF | Every request that changes data must arrive with an `Origin` equal to `APP_BASE_URL`; JSON-only API |
| XSS | React does the escaping; no HTML inserted by hand; plain text only. CSP `default-src 'self'` with no inline scripts, `frame-ancestors 'none'` |
| Security headers | HSTS, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`; API responses are not cached, except photos, which the browser keeps so it does not download them again |
| Photos left in the browser after signing out | On sign out, on account deletion and when the server refuses a closed or expired session, it asks the browser to empty its cache. This works only over HTTPS (or `localhost`) and in browsers that support it; a session left to expire without opening the app again does not empty it. On a shared device, clear the browser cache too |
| Huge requests | Limit on the size of requests and photos (10 MB) |
| Spoofed IP to get round the limits | Explicit `TRUST_PROXY`: `none`, `loopback` (Caddy or Nginx on the same machine) or `cloudflare` (only from a local cloudflared). Behind a proxy, only the last address added by the proxy counts |

## Data

| Risk | What Spuntino does |
|---|---|
| Reading or changing other people's data | Authorisation on the server, denied by default; every query filtered by owner; access tests for every route and role |
| SQL injection | Parameterised queries only (Drizzle); raw SQL is limited and reviewed |
| Nosy admin | Admins see users' places read only, and every view is recorded in the activity log. No impersonation |
| Location in photos | EXIF and GPS data removed from every uploaded photo |
| Secrets stored in the database | 2FA secrets, NAS passwords, the SMTP password and cloud configurations encrypted with AES-256-GCM, with a key derived from `APP_SECRET_KEY`. Passwords and configurations are never sent back to the browser |
| Secrets in logs | Passwords, codes, cookies, tokens and SMB credentials are redacted; a test checks this. Cloud configurations are redacted too |
| Traceability | Log of sign-ins and sensitive operations kept for 90 days, with the network (`/24` for IPv4, `/48` for IPv6) instead of the exact IP |
| Right to be forgotten | Export of your own data as JSON, or as a ZIP with photos and receipts; account deletion with 30 days to change your mind, then everything is erased |
| Photos left on disk with no place or user | Maintenance (every 6 hours) moves them to `uploads-orphans`, outside the backups, and deletes them after 7 days, with a line in the log. If it recognises no photo at all, or too many are unknown, it touches nothing and logs it |

## Backups

- Every backup is an archive encrypted with [age](https://age-encryption.org), with a key derived from `APP_SECRET_KEY`, in a folder that only the service can read.
- Before saving a backup, Spuntino reads it back and verifies it; on NAS devices it writes, reads back and compares every copy.
- A restore checks the checksum and the contents of the archive, rejects backups from newer versions, runs in a single transaction (if it fails, nothing changes), creates a safety backup first and signs everyone out at the end.
- NAS passwords are never passed on the `smbclient` command line, and the commands sent to the NAS accept only checked file names.

### Copies in the cloud

Copies in the cloud use rclone.

- Archives leave the server already encrypted with age: the provider cannot read them.
- The rclone configuration is encrypted in the database like the NAS password. The API never returns it and it does not end up in the logs. rclone receives it in a temporary file that only the service can read.
- Only the `drive`, `onedrive`, `dropbox` and `s3` types are accepted. `local`, `alias`, `sftp`, `crypt` and the others are rejected, as they could reach the server's disk or other hosts.
- Only one section is accepted, and Spuntino rewrites its name.
- rclone runs inside the same sandbox as the service.

Give each service the bare minimum:

| Service | Recommended access |
|---|---|
| Google Drive | `drive.file` scope: only the files created by rclone and Spuntino |
| Cloudflare R2 | **Object Read & Write** token limited to a single bucket |
| OneDrive, Dropbox | The standard rclone configuration gives access to all the files of the account: if you do not want that, use a dedicated account |

## Server and distribution

- The service runs as a dedicated user, in a systemd sandbox: system files read only, writing only to uploads and backups, no additional privileges, filtered system calls.
- The database can be reached only from the local socket, with no password and no open ports.
- Releases have SHA-256 checksums and a GitHub provenance attestation; `update.sh` verifies the checksum before installing. The bundled Node.js is the official binary, verified with the signatures of the Node.js project.
- Updating from the panel: the app never becomes root. It only creates an empty file; a separate systemd service deletes it without reading it and runs `update.sh` on the latest published release. A compromised app can therefore at most cause the latest official release to be installed, not a version or an archive of its choosing. The outcome is kept in a folder owned by root that the service can only read. You turn it off with `/etc/spuntino/no-panel-update`.
- Every release lists the npm components it contains in an SBOM file (CycloneDX format), to feed to a tool that looks for known vulnerabilities.
- In CI: lint, type checking, tests, code analysis with CodeQL, `pnpm audit`; Dependabot updates the dependencies.
- The update check only asks GitHub for the latest release, without the instance's domain, version or cookies.
