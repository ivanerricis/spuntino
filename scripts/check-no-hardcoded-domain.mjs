#!/usr/bin/env node
// Fails when source code contains an absolute http(s) URL outside the allowlist.
// The public domain must come only from APP_BASE_URL (see docs/analisi.md §11.6).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

const ROOTS = ['src', 'index.html', 'public/prefs-boot.js'];
const ALLOW = [
  /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?/,
  /^https?:\/\/[a-z0-9.-]+\.(test|example)(\/|$|:)/i, // reserved test domains in tests
  /^https:\/\/ui\.shadcn\.com\/schema\.json$/,
  // XML namespace of inline SVG (data: URIs in CSS): an identifier, never fetched.
  /^http:\/\/www\.w3\.org\/2000\/svg$/,
  /^https:\/\/(www\.)?openstreetmap\.org\/copyright/,
  // Default third-party map services (admin can change them from the UI); not the app's own domain.
  /^https:\/\/tile\.openstreetmap\.org\/\{z\}\/\{x\}\/\{y\}\.png$/,
  /^https:\/\/nominatim\.openstreetmap\.org$/,
  /^https:\/\/photon\.komoot\.io$/,
  // Public "Open in Google Maps" link (no key, no SDK: docs/analisi.md §14, option 1).
  /^https:\/\/www\.google\.com\/maps\/search\/\?api=1&query=/,
  // The other maps apps a user can pick in Aspetto (public links, no key): Apple Maps, OpenStreetMap, Waze.
  /^https:\/\/maps\.apple\.com\/(\?(ll|q)=|$)/,
  /^https:\/\/www\.openstreetmap\.org\/(\?mlat=|search\?query=)/,
  /^https:\/\/waze\.com\/ul\?(ll|q)=/,
  // Where Google gives a user their own saved places, to import them (a link, nothing is sent).
  /^https:\/\/takeout\.google\.com\/$/,
  // The project's documentation site (src/client/lib/docs.ts), the same for every installation.
  /^https:\/\/ivanerricis\.github\.io\/spuntino\//,
  // Have I Been Pwned k-anonymity range API (only 5 hex chars of the SHA-1 are sent).
  /^https:\/\/api\.pwnedpasswords\.com\/range\//,
  // Daily update check and release links (UPDATE_CHECK_REPO, can be off): the project's releases, not this server.
  /^https:\/\/api\.github\.com\/repos\//,
  /^https:\/\/github\.com\/\$\{/,
  // The website of a place, written by the user without https (src/shared/contacts.ts).
  /^https:\/\/\$\{v\}$/,
];
const URL_RE = /https?:\/\/[^\s'"`)<>]+/g;
const files = [];
const walk = (p) => {
  const s = statSync(p);
  if (s.isDirectory()) for (const f of readdirSync(p)) walk(path.join(p, f));
  else if (/\.(ts|tsx|js|mjs|html|css|json)$/.test(p)) files.push(p);
};
for (const r of ROOTS) walk(r);

const problems = [];
for (const file of files) {
  readFileSync(file, 'utf8')
    .split('\n')
    .forEach((line, i) => {
      for (const m of line.matchAll(URL_RE)) {
        if (!ALLOW.some((re) => re.test(m[0]))) problems.push(`${file}:${i + 1}  ${m[0]}`);
      }
    });
}
if (problems.length) {
  console.error('URL assoluti non consentiti (usa APP_BASE_URL o percorsi relativi):\n' + problems.join('\n'));
  process.exit(1);
}
console.log(`OK: nessun dominio hardcodato in ${files.length} file.`);
