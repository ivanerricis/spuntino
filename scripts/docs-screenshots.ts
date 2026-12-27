/**
 * Screenshots of the documentation site (site/public/screenshots): `pnpm build && pnpm docs:screenshots`.
 *
 * The images are public, so the app runs on its own throwaway database (<name>_docs_e2e, dropped and created again
 * at every run, on the server of TEST_DATABASE_URL) with invented places: never the development data. Every screen
 * is taken in Italian and English, light and dark; Shot.vue picks the right one.
 */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium, request, type Browser, type Page } from '@playwright/test';
import postgres from 'postgres';
import sharp from 'sharp';
import type { UpdateOverview } from '../src/shared/updates';
import { loadTestEnv } from './test-env';
import { base32Encode } from '../src/server/auth/base32';
import { hashPassword } from '../src/server/auth/password';
import { encrypt, keyFromBase64 } from '../src/server/auth/secret-box';
import { totpCode } from '../src/server/auth/totp';
import { createDatabase, type Database } from '../src/server/db/client';
import {
  backupCopies,
  backupDestinations,
  backupRuns,
  backupSettings,
  totpCredentials,
  userPreferences,
  users,
} from '../src/server/db/schema';
import { uuidv7 } from '../src/server/db/ids';

const OUT = 'site/public/screenshots';
const PORT = 4176;
const BASE = `http://127.0.0.1:${PORT}`;
const PASSWORD = randomBytes(18).toString('base64url');
const KEY = randomBytes(32).toString('base64');

type Lang = 'it' | 'en';
type State = Awaited<ReturnType<Awaited<ReturnType<typeof request.newContext>>['storageState']>>;

interface Venue {
  name: string;
  category: string;
  city: string;
  address?: string;
  notes?: string;
  tags?: string[];
  phone?: string;
  website?: string;
  visits?: { rating: number; visitedOn: string; review?: string; spent?: number }[];
}

// Invented places; the first two of each list are the ones opened by the screenshots.
const VENUES: Record<Lang, Venue[]> = {
  it: [
    {
      name: 'Trattoria del Glicine',
      category: 'ristorante',
      city: 'Bologna',
      address: 'Via delle Tovaglie Finte 12',
      notes: 'Consigliata da Marta. Chiedere un tavolo nel cortile.',
      tags: ['Con amici', "All'aperto"],
      phone: '+39 051 555 0123',
      website: 'https://www.trattoriadelglicine.example',
      visits: [
        { rating: 4.5, visitedOn: '2026-11-21', review: 'Tortellini in brodo da applauso.', spent: 32 },
        { rating: 5, visitedOn: '2026-09-12', review: 'Lasagne perfette, servizio gentilissimo.', spent: 28.5 },
      ],
    },
    {
      name: 'Forno Tre Spighe',
      category: 'panificio_forno',
      city: 'Bologna',
      notes: 'Provare la focaccia alle olive.',
    },
    {
      name: 'Pizzeria Luna Piena',
      category: 'pizzeria',
      city: 'Napoli',
      visits: [
        { rating: 5, visitedOn: '2026-10-03' },
        { rating: 4.5, visitedOn: '2026-08-14' },
        { rating: 4.5, visitedOn: '2026-05-02' },
      ],
    },
    {
      name: 'Gelateria Neve Dolce',
      category: 'gelateria',
      city: 'Firenze',
      visits: [
        { rating: 4, visitedOn: '2026-08-20' },
        { rating: 4.5, visitedOn: '2026-07-11' },
      ],
    },
    { name: 'Osteria Vecchio Mulino', category: 'ristorante', city: 'Torino' },
    {
      name: 'Pub La Botte Storta',
      category: 'pub',
      city: 'Milano',
      visits: [{ rating: 3.5, visitedOn: '2026-06-18' }],
    },
  ],
  en: [
    {
      name: 'The Wisteria Table',
      category: 'ristorante',
      city: 'Bristol',
      address: '12 Made-up Lane',
      notes: 'Recommended by Martha. Ask for a table in the courtyard.',
      tags: ['With friends', 'Outdoors'],
      phone: '+44 117 496 0123',
      website: 'https://www.wisteriatable.example',
      visits: [
        { rating: 4.5, visitedOn: '2026-11-21', review: 'The mushroom pie deserves applause.', spent: 32 },
        { rating: 5, visitedOn: '2026-09-12', review: 'Perfect roast, very kind service.', spent: 28.5 },
      ],
    },
    { name: 'Three Ears Bakery', category: 'panificio_forno', city: 'Bristol', notes: 'Try the olive focaccia.' },
    {
      name: 'Full Moon Pizza',
      category: 'pizzeria',
      city: 'London',
      visits: [
        { rating: 5, visitedOn: '2026-10-03' },
        { rating: 4.5, visitedOn: '2026-08-14' },
        { rating: 4.5, visitedOn: '2026-05-02' },
      ],
    },
    {
      name: 'Sweet Snow Gelato',
      category: 'gelateria',
      city: 'Brighton',
      visits: [
        { rating: 4, visitedOn: '2026-08-20' },
        { rating: 4.5, visitedOn: '2026-07-11' },
      ],
    },
    { name: 'The Old Mill Inn', category: 'ristorante', city: 'York' },
    { name: 'The Crooked Barrel', category: 'pub', city: 'Leeds', visits: [{ rating: 3.5, visitedOn: '2026-06-18' }] },
  ],
};

const LABELS = {
  it: { filters: 'Filtri', markVisited: 'Segna come visitato' },
  en: { filters: 'Filters', markVisited: 'Mark as visited' },
} as const;

function databaseUrls(): { admin: string; name: string; url: string } {
  loadTestEnv();
  const base = process.env.TEST_DATABASE_URL;
  if (!base) throw new Error('TEST_DATABASE_URL mancante (vedi .env.example)');
  const u = new URL(base);
  if (!u.pathname.endsWith('_test')) throw new Error('TEST_DATABASE_URL deve finire con _test');
  if (!['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)) throw new Error('Solo su un database locale.');
  const name = `${u.pathname.slice(1, -'_test'.length)}_docs_e2e`;
  u.pathname = `/${name}`;
  return { admin: base, name, url: u.toString() };
}

async function waitForServer(): Promise<void> {
  for (let i = 0; i < 120; i++) {
    const ok = await fetch(`${BASE}/readyz`).then(
      (r) => r.ok,
      () => false,
    );
    if (ok) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('Il server non è partito.');
}

async function createAccount(db: Database, username: string, lang: Lang, role: 'user' | 'admin', setup2fa = false) {
  const id = uuidv7();
  await db.insert(users).values({
    id,
    username,
    email: `${username}@example.test`,
    emailVerifiedAt: new Date(),
    passwordHash: await hashPassword(PASSWORD),
    role,
    mustChangePassword: false,
    mustSetup2fa: setup2fa,
    // No reminder toast over the screenshots.
    last2faReminderAt: new Date(),
  });
  await db.insert(userPreferences).values({ userId: id, locale: lang });
  const secret = randomBytes(20);
  if (role === 'admin') {
    await db.insert(totpCredentials).values({
      userId: id,
      secretEnc: encrypt(keyFromBase64(KEY), base32Encode(secret)),
      confirmedAt: new Date(),
    });
  }
  return { username, secret: role === 'admin' ? secret : undefined };
}

async function signIn(account: { username: string; secret: Buffer | undefined }) {
  const ctx = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: BASE } });
  const res = await ctx.post('/api/auth/login', { data: { identifier: account.username, password: PASSWORD } });
  if (!res.ok()) throw new Error(`login: ${res.status()} ${await res.text()}`);
  if (account.secret) {
    const code = await ctx.post('/api/auth/2fa', { data: { code: totpCode(account.secret, new Date()) } });
    if (!code.ok()) throw new Error(`2FA: ${code.status()} ${await code.text()}`);
  }
  return ctx;
}

/** Creates the venues through the API; returns their ids in the order of the list. */
async function addVenues(ctx: Awaited<ReturnType<typeof signIn>>, venues: Venue[]): Promise<string[]> {
  const { categories } = (await (await ctx.get('/api/categories')).json()) as {
    categories: { id: string; nameKey: string | null }[];
  };
  const ids: string[] = [];
  // The last one created is the first in the list: from the bottom up.
  for (const v of [...venues].reverse()) {
    const category = categories.find((c) => c.nameKey === `categories.${v.category}`);
    if (!category) throw new Error(`Categoria sconosciuta: ${v.category}`);
    const visits = [...(v.visits ?? [])].reverse().map((x) => ({ ...x, ...(x.spent ? { currency: 'EUR' } : {}) }));
    const res = await ctx.post('/api/places', {
      data: {
        name: v.name,
        categoryId: category.id,
        city: v.city,
        ...(v.address ? { address: v.address } : {}),
        ...(v.notes ? { notes: v.notes } : {}),
        ...(v.tags ? { tags: v.tags } : {}),
        ...(v.phone ? { phone: v.phone } : {}),
        ...(v.website ? { website: v.website } : {}),
        ...(visits[0] ? { status: 'visited', firstVisit: visits[0] } : { status: 'to_visit' }),
      },
    });
    if (!res.ok()) throw new Error(`luogo: ${res.status()} ${await res.text()}`);
    const { id } = (await res.json()) as { id: string };
    for (const visit of visits.slice(1)) {
      const r = await ctx.post(`/api/places/${id}/visits`, { data: visit });
      if (!r.ok()) throw new Error(`visita: ${r.status()} ${await r.text()}`);
    }
    ids.unshift(id);
  }
  return ids;
}

async function addBackups(db: Database, dir: string): Promise<void> {
  const nas = uuidv7();
  await db.insert(backupDestinations).values({
    id: nas,
    kind: 'smb',
    name: 'NAS',
    smbHost: 'nas.example.test',
    smbShare: 'backup',
    smbPath: 'spuntino',
    smbUsername: 'spuntino',
    lastTestAt: new Date(),
    lastTestOk: true,
  });
  const settings = { enabled: true, frequency: 'daily' as const, timeLocal: '03:30' };
  await db
    .insert(backupSettings)
    .values({ id: 1, ...settings })
    .onConflictDoUpdate({ target: backupSettings.id, set: settings });
  for (let day = 1; day <= 3; day++) {
    const at = new Date();
    at.setDate(at.getDate() - day + 1);
    at.setHours(3, 30, 0, 0);
    const end = new Date(at.getTime() + 41_000);
    const id = uuidv7();
    const day8 = at.toISOString().slice(0, 10).replaceAll('-', '');
    const fileName = `spuntino-${day8}-033000-scheduled.tar.age`;
    await writeFile(path.join(dir, fileName), '');
    await db.insert(backupRuns).values({
      id,
      trigger: 'scheduled',
      status: 'success',
      startedAt: at,
      finishedAt: end,
      fileName,
      sizeBytes: 48_300_000 - day * 310_000,
      sha256: randomBytes(32).toString('hex'),
      appVersion: '1.4.0',
      schemaVersion: '0012_keep_7',
    });
    await db
      .insert(backupCopies)
      .values({ runId: id, destinationId: nas, status: 'success', startedAt: end, verifiedAt: end, attempts: 1 });
  }
}

const UPDATES: UpdateOverview = {
  currentVersion: '1.4.0',
  available: { version: '1.5.0', url: 'https://example.test/' },
  checkEnabled: true,
  runnerInstalled: true,
  pending: false,
  notPickedUp: null,
  status: null,
  log: null,
  settings: { enabled: true, frequency: 'weekly', timeLocal: '04:30', weekday: 7 },
  timeZone: 'Europe/Rome',
  nextRunAt: null,
};

async function shoot(
  browser: Browser,
  lang: Lang,
  theme: 'light' | 'dark',
  states: Record<string, State>,
  ids: string[],
) {
  const take = async (
    name: string,
    who: string,
    url: string,
    opts: { wide?: boolean; act?: (page: Page) => Promise<void> } = {},
  ) => {
    const context = await browser.newContext({
      baseURL: BASE,
      storageState: states[who]!,
      locale: lang === 'it' ? 'it-IT' : 'en-GB',
      timezoneId: 'Europe/Rome',
      viewport: opts.wide ? { width: 1280, height: 800 } : { width: 375, height: 760 },
      deviceScaleFactor: opts.wide ? 1.5 : 2,
      hasTouch: !opts.wide,
      isMobile: !opts.wide,
      reducedMotion: 'reduce',
      serviceWorkers: 'block',
    });
    await context.addInitScript((t) => {
      localStorage.setItem('spuntino:prefs', JSON.stringify({ theme: t }));
      // Otherwise the account gives back the theme of the first screenshot.
      localStorage.setItem('spuntino:prefs-sync', JSON.stringify({ off: true, user: null, pending: false }));
    }, theme);
    // Nothing leaves this machine, and the updates page gets a fixed answer.
    await context.route(
      (u) => u.origin !== BASE,
      (r) => r.abort(),
    );
    await context.route('**/api/admin/updates', (r) => r.fulfill({ json: UPDATES }));
    // The folder and free space of the machine that takes the screenshots must not end up on the site.
    await context.route('**/api/admin/backups', async (r) => {
      const res = await r.fetch();
      const json = (await res.json()) as object;
      const destination = { path: '/var/backups/spuntino', freeBytes: 14_200_000_000 };
      await r.fulfill({ response: res, json: { ...json, destination } });
    });
    const page = await context.newPage();
    // A screen that shows an error must stop the script, not end up on the site.
    const failed: string[] = [];
    page.on('response', (r) => {
      if (r.status() >= 400) failed.push(`${r.status()} ${r.url()}`);
    });
    await page.goto(url);
    await page.locator('h1').first().waitFor();
    await page.locator('[aria-busy="true"]').first().waitFor({ state: 'detached' });
    await opts.act?.(page);
    await page.evaluate('document.fonts.ready.then(() => true)');
    await page.waitForTimeout(400);
    if (failed.length) throw new Error(`${name} (${lang}): ${failed.join(', ')}`);
    const file = path.join(OUT, `${name}-${lang}-${theme}.webp`);
    await sharp(await page.screenshot())
      .webp({ quality: 82 })
      .toFile(file);
    await context.close();
    console.log(file);
  };
  const t = LABELS[lang];
  await take('places', 'user', '/');
  await take('place', 'user', `/luoghi/${ids[0]}`);
  await take('visit', 'user', `/luoghi/${ids[1]}`, {
    act: async (page) => {
      await page.getByRole('button', { name: t.markVisited }).first().click();
      await page.getByRole('dialog').waitFor();
    },
  });
  await take('filters', 'user', '/', {
    act: async (page) => {
      await page.getByRole('button', { name: t.filters }).first().click();
      await page.getByRole('dialog').waitFor();
    },
  });
  await take('appearance', 'user', '/impostazioni/aspetto');
  await take('two-factor', 'setup', '/');
  await take('backup', 'admin', '/impostazioni/amministrazione/backup', { wide: true });
  await take('updates', 'admin', '/impostazioni/amministrazione/aggiornamenti', { wide: true });
}

const { admin, name, url } = databaseUrls();
const sqlAdmin = postgres(admin, { max: 1, onnotice: () => {} });
await sqlAdmin.unsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
await sqlAdmin.unsafe(`CREATE DATABASE "${name}"`);
const uploads = await mkdtemp(path.join(tmpdir(), 'spuntino-docs-'));
const backups = await mkdtemp(path.join(tmpdir(), 'spuntino-docs-backup-'));
const server = spawn(process.execPath, ['dist/server/main.js'], {
  stdio: 'inherit',
  env: {
    ...process.env,
    APP_BASE_URL: BASE,
    PORT: String(PORT),
    NODE_ENV: 'test',
    LOG_LEVEL: 'warn',
    STATIC_DIR: 'dist/client',
    DATABASE_URL: url,
    APP_SECRET_KEY: KEY,
    HIBP_ENABLED: 'false',
    UPLOADS_DIR: uploads,
    BACKUP_DIR: backups,
  },
});
const database = createDatabase(url, { max: 2 });
const browser = await chromium.launch();
try {
  await waitForServer();
  await mkdir(OUT, { recursive: true });
  await addBackups(database.db, backups);
  const language = async (lang: Lang) => {
    const states: Record<string, State> = {};
    let ids: string[] = [];
    const accounts = {
      user: await createAccount(database.db, `${lang === 'it' ? 'giulia' : 'julia'}.demo`, lang, 'user'),
      setup: await createAccount(database.db, `setup.${lang}`, lang, 'user', true),
      admin: await createAccount(database.db, `admin.${lang}`, lang, 'admin'),
    };
    for (const [key, account] of Object.entries(accounts)) {
      const ctx = await signIn(account);
      if (key === 'user') ids = await addVenues(ctx, VENUES[lang]);
      states[key] = await ctx.storageState();
      await ctx.dispose();
    }
    for (const theme of ['light', 'dark'] as const) await shoot(browser, lang, theme, states, ids);
  };
  await Promise.all([language('it'), language('en')]);
} finally {
  await browser.close();
  await database.close();
  server.kill();
  await new Promise((r) => (server.exitCode === null ? server.once('exit', r) : r(null)));
  await sqlAdmin.unsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  await sqlAdmin.end();
  await rm(uploads, { recursive: true, force: true });
  await rm(backups, { recursive: true, force: true });
}
