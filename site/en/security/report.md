---
title: Reporting a vulnerability
description: How to report a Spuntino vulnerability privately and which versions receive fixes.
---

# Reporting a vulnerability

Which versions receive security fixes and how to report a problem: for anyone who finds one in Spuntino.

## Supported versions

Only the latest published minor release receives security fixes.

## How to report

::: danger Danger
**Do not open a public issue.**
:::

Use [GitHub's private reporting](https://github.com/ivanerricis/spuntino/security/advisories/new): the repository's *Security* tab → *Report a vulnerability*.

Include:

- version;
- installation method;
- steps to reproduce;
- impact.

Do not include real personal data.

You can expect a reply within about 7 days. We will agree together on when to publish the fix.

## Project practices

- Countermeasures and known limits are described in [Countermeasures](/en/security/) and [Known limits](/en/security/limits); the full threat model and the OWASP ASVS checklist are in [analisi.md](https://github.com/ivanerricis/spuntino/blob/main/docs/analisi.md), in the section "Sicurezza e threat model leggero" (the document is in Italian).
- CI runs `pnpm audit`; Dependabot keeps the dependencies up to date.
- Releases are published with SHA-256 checksums and a GitHub provenance attestation.
