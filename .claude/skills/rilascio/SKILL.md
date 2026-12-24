---
name: rilascio
description: Prepare a Spuntino release (version bump, CHANGELOG, tag, CI, draft GitHub release) without ever publishing on your own. Use when the user asks for a release, a new version, a release candidate, "rilascia", "facciamo la 1.x".
---

# Rilascio

Spuntino ships as a GitHub release. Pushing a tag `vX.Y.Z` (equal to `package.json`) makes `release.yml` run the whole
`ci.yml` on the tag: every check, then the linux-x64 archive, built once and installed on the Ubuntu runner (install,
update, rollback) and on Debian 13. That very archive is published, with `SHA256SUMS`, `get.sh` and an attestation, as a
**draft** release (marked pre-release when the version has a `-`, e.g. `v1.0.0-rc.1`). Only a published release reaches
`update.sh` and the "new version" notice of installed servers, so publishing is the point of no return. Answer the user
in Italian.

## Steps

1. **Ask the version** if the user did not give it (semver; `-rc.N` for a release candidate).
2. **Run the `controlli-completi` skill**. Do not go on with anything red.
3. **Bump** `version` in `package.json` (nothing else uses a hardcoded version).
4. **CHANGELOG.md**: turn `## [Non rilasciato]` into `## [X.Y.Z] - YYYY-MM-DD` (today's date), leave an empty
   `## [Non rilasciato]` above it, keep the "Note di migrazione" section accurate (new migrations, config changes,
   anything an admin must do before `update.sh`).
5. **Show the user the diff** and ask, with the questionnaire, before each of these, one at a time (`main` is
   protected: never push to it directly):
   - the commit on a release branch (no attribution trailers), its push and the pull request;
   - the merge, once the CI of the pull request is green;
   - the tag on the merged `main` (`git tag -a vX.Y.Z -m "Spuntino X.Y.Z"` then `git push origin vX.Y.Z`).
6. **Watch the release workflow** (`gh run watch`, in the background): it includes the whole CI, and the draft appears
   only at the end. If a job fails, fix it, delete the draft and the tag only with the user's yes, and start again from
   step 5.
7. **Check the draft**: `gh release view vX.Y.Z` — archive name, `SHA256SUMS`, `get.sh`, notes, pre-release flag. Download the
   archive to the scratchpad and verify the checksum and `gh attestation verify`.
8. **Ask the user to publish** the draft, or to do it themselves from GitHub. Never publish, never edit a published
   release, never move or delete a pushed tag without an explicit yes in chat.

## After publishing

- Suggest updating a test server before telling other people: from the panel (Impostazioni → Amministrazione →
  Aggiornamenti, "Aggiorna ora") or with `sudo /opt/spuntino/current/deploy/update.sh`.
- Remind the user to look at the "new version" notice in Riepilogo (admin) on an older install.
