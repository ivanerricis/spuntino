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
  /^https:\/\/(www\.)?openstreetmap\.org\/copyright/,
  // Default third-party map services (admin can change them from the UI); not the app's own domain.
  /^https:\/\/tile\.openstreetmap\.org\/\{z\}\/\{x\}\/\{y\}\.png$/,
  /^https:\/\/nominatim\.openstreetmap\.org$/,
  // Have I Been Pwned k-anonymity range API (only 5 hex chars of the SHA-1 are sent).
  /^https:\/\/api\.pwnedpasswords\.com\/range\//,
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
