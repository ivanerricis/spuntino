---
name: controlli-completi
description: Run every check Spuntino's CI runs, locally and in the right order (format, lint, types, hardcoded domain, docs, tests with coverage, build, e2e, shellcheck, dependency audit), then summarise what failed. Use before a commit, a release, or when the user asks for "tutti i controlli", "i test completi", "è tutto verde?".
---

# Controlli completi

Run the checks in this order and stop to look at the first one that fails: the later ones depend on the earlier ones
(the e2e run against the build, the build needs the types). Answer the user in Italian.

## Before you start

- On the Windows dev machine, open PowerShell and load the environment first (fnm, age, `TEST_DATABASE_URL`,
  `PG_TOOLS_DOCKER`); it lives in the session scratchpad as `env.ps1`. If it is missing, rebuild it from
  `.env.example` and the dev compose file: never write real secrets into the repo.
- Make sure the containers are up: `pnpm db:up` (PostgreSQL on port 5434 and Mailpit for the email tests),
  `pnpm nas:up` for the NAS tests (`SMB_TOOLS_DOCKER=spuntino-samba-1`) and `pnpm cloud:up` for the cloud ones
  (MinIO, `RCLONE_TOOLS_DOCKER=spuntino-rclone-1`). Without them those tests are skipped here, not in CI.
- `.claude/launch.json` holds the dev `APP_SECRET_KEY`: never print it, never commit it.

## The checks

| # | Command | What it catches |
|---|---|---|
| 1 | `pnpm exec prettier --check .` | formatting (fix with `pnpm format`, then look at the diff) |
| 2 | `pnpm exec eslint .` | lint: errors fail, the known warnings (react-refresh) are accepted |
| 3 | `pnpm typecheck` | TypeScript, strict with `exactOptionalPropertyTypes` |
| 4 | `pnpm check:domain`, `pnpm check:unused` | no hardcoded domain anywhere; no unused file, export or dependency |
| 5 | `pnpm docs:build` | the documentation site: a broken internal link fails |
| 6 | `pnpm test:coverage` | unit + DOM + integration (real PostgreSQL), with the coverage floors in `vitest.config.ts` |
| 7 | `pnpm build` | client (Vite, PWA) and server (tsup) |
| 8 | `pnpm test:e2e` | Playwright desktop + mobile, with axe; **always after `pnpm build`**: it runs on `dist/` |
| 9 | `docker run --rm -v "${PWD}:/mnt" -w /mnt koalaman/shellcheck:stable -x deploy/*.sh deploy/spuntino-cli tests/deploy/*.sh` | shell scripts |
| 10 | `bash tests/deploy/cloudflare-tunnel-test.sh` | the Cloudflare Tunnel script, with a fake `cloudflared` (needs Linux: a container on Windows) |
| 11 | `pnpm audit --prod --audit-level high` | known vulnerabilities in the production dependencies |

The package checks run in CI, because the archive is built on Linux x86_64: `deploy/package-release.sh`, then the
install on Debian 13 (`tests/deploy/debian-test.sh`, needs only Docker and an archive) and on Ubuntu with update and
rollback (`tests/deploy/ci-deploy.sh`, installs on the machine it runs on: never run it here). Say in the report that
they were not run.

Long steps (6, 8) go in the background; wait for the notification instead of polling.

## When something fails

- Re-run only the failing file or test first (`pnpm exec vitest run <file>`, `pnpm exec playwright test <spec> -g "<name>"`).
- An e2e that fails after a client change is often an old build: rebuild before blaming the code.
- A flaky failure (passes when re-run alone, e.g. axe on a stacked toast under load) is reported as flaky, with the
  test name, not hidden. A failure that comes back is a bug: find the cause.
- Never lower a coverage floor or skip a test to get green without asking the user.

## Report

A short table: each check, ✅ or ❌, the counts (tests passed / failed / skipped, coverage per area) and, for each
failure, the file, the cause and what you changed or propose. Say clearly what you did not run.
