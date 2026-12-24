/**
 * Stress test, for development machines only: never point it at a real instance.
 *
 *   pnpm build && pnpm exec tsx scripts/stress.ts [--seconds 8] [--heavy 5000]
 *
 * Needs TEST_DATABASE_URL (like the integration tests). It recreates <name>_stress from scratch, fills it with
 * users and places, starts dist/server/main.js on a spare port and measures each scenario at several
 * concurrency levels: requests per second, p50/p95/p99 latency, errors by status. The report is printed
 * and written to test-results/stress.json.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { and, isNotNull, isNull } from 'drizzle-orm';
import postgres from 'postgres';
import sharp from 'sharp';
import { base32Encode } from '../src/server/auth/base32';
import { hashPassword } from '../src/server/auth/password';
import { encrypt, keyFromBase64 } from '../src/server/auth/secret-box';
import { totpCode } from '../src/server/auth/totp';
import { assertLocalDatabase } from './local-db';
import { loadTestEnv } from './test-env';
import { createDatabase } from '../src/server/db/client';
import { uuidv7 } from '../src/server/db/ids';
import { runMigrations } from '../src/server/db/migrate';
import { categories, places, placeVisits, totpCredentials, users } from '../src/server/db/schema';
import { normalizeForSearch, placeSearchText } from '../src/server/text';

const arg = (name: string, fallback: number) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? Number(process.argv[i + 1]) : fallback;
};
const SECONDS = arg('seconds', 8);
const HEAVY_PLACES = arg('heavy', 5000);
const USERS = 20;
const LIGHT_PLACES = 200;
const PORT = 4180;
const BASE = `http://127.0.0.1:${PORT}`;
const PASSWORD = 'stress test password for local runs';
const SECRET_KEY = randomBytes(32).toString('base64');

loadTestEnv();
const base = process.env.TEST_DATABASE_URL;
if (!base) throw new Error('TEST_DATABASE_URL is required (see .env.example)');
assertLocalDatabase(base, 'stress');
const target = new URL(base);
const baseName = target.pathname.slice(1);
if (!baseName.endsWith('_test')) throw new Error(`Refusing "${baseName}": name must end in _test`);
const dbName = `${baseName.slice(0, -'_test'.length)}_stress`;
target.pathname = `/${dbName}`;
const DATABASE_URL = target.toString();

// ─── Data ──────────────────────────────────────────────────────────────────────────────────────────────
const CITIES = ['Napoli', 'Roma', 'Milano', 'Bologna', 'Torino', 'Firenze', 'Palermo', 'Bari', 'Genova', 'Verona'];
const WORDS = ['pizza', 'gelato', 'birra', 'caffè', 'pasta', 'sushi', 'panino', 'vino', 'cornetto', 'arrosticini'];
const pick = <T>(a: readonly T[], i: number) => a[i % a.length]!;

async function prepareDatabase() {
  const admin = postgres(base!, { max: 1, onnotice: () => {} });
  await admin.unsafe(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
  await admin.unsafe(`CREATE DATABASE "${dbName}"`);
  await admin.end();
  await runMigrations(DATABASE_URL);
  const { db, close } = createDatabase(DATABASE_URL, { max: 4 });
  const hash = await hashPassword(PASSWORD);
  const subs = await db
    .select({ id: categories.id })
    .from(categories)
    .where(and(isNull(categories.ownerId), isNotNull(categories.parentId), isNull(categories.archivedAt)));
  const leafs = subs.map((s) => s.id);

  const userIds: string[] = [];
  for (let u = 0; u < USERS; u++) {
    const id = uuidv7();
    userIds.push(id);
    await db.insert(users).values({
      id,
      username: `stress${u}`,
      email: `stress${u}@example.test`,
      emailVerifiedAt: new Date(),
      passwordHash: hash,
      role: u === 0 ? 'admin' : 'user',
      mustChangePassword: false,
      mustSetup2fa: false,
    });
  }
  const secret = randomBytes(20);
  await db.insert(totpCredentials).values({
    userId: userIds[0]!,
    secretEnc: encrypt(keyFromBase64(SECRET_KEY), base32Encode(secret)),
    confirmedAt: new Date(),
  });

  // User 1 is the heavy one; the others have a normal collection.
  let total = 0;
  for (let u = 1; u < USERS; u++) {
    const count = u === 1 ? HEAVY_PLACES : LIGHT_PLACES;
    for (let start = 0; start < count; start += 500) {
      const rows = [];
      const visitRows: (typeof placeVisits.$inferInsert)[] = [];
      for (let i = start; i < Math.min(count, start + 500); i++) {
        const name = `${pick(['Da', 'Bar', 'Trattoria', 'Pizzeria', 'Osteria'], i)} ${pick(WORDS, i * 7)} ${i}`;
        const city = pick(CITIES, i * 3);
        const visited = i % 3 !== 0;
        const review = visited
          ? `Ottimo ${pick(WORDS, i)} e ${pick(WORDS, i + 3)}, da tornare. ${'Bla '.repeat(i % 40)}`
          : null;
        const id = uuidv7();
        const halves = visited ? (i % 10) + 1 : null;
        if (visited) visitRows.push({ placeId: id, rating: halves!, review, visitedOn: '2026-06-01' });
        rows.push({
          id,
          userId: userIds[u]!,
          categoryId: pick(leafs, i),
          name,
          nameNormalized: normalizeForSearch(name),
          status: visited ? ('visited' as const) : ('to_visit' as const),
          rating: halves,
          visitCount: visited ? 1 : 0,
          visitedOn: visited ? '2026-06-01' : null,
          address: `Via ${pick(WORDS, i)} ${i}`,
          city,
          lat: visited ? 40 + (i % 100) / 100 : null,
          lng: visited ? 14 + (i % 100) / 100 : null,
          searchText: placeSearchText({ name, city, reviews: [review] }),
        });
      }
      await db.insert(places).values(rows);
      if (visitRows.length) await db.insert(placeVisits).values(visitRows);
      total += rows.length;
    }
  }
  const [someLeaf] = leafs;
  await close();
  return { secret, total, categoryId: someLeaf! };
}

// ─── Server ────────────────────────────────────────────────────────────────────────────────────────────
function startServer(): Promise<ChildProcess> {
  const child = spawn(process.execPath, ['dist/server/main.js'], {
    env: {
      ...process.env,
      APP_BASE_URL: BASE,
      PORT: String(PORT),
      NODE_ENV: 'test',
      LOG_LEVEL: 'warn',
      STATIC_DIR: 'dist/client',
      DATABASE_URL,
      APP_SECRET_KEY: SECRET_KEY,
      HIBP_ENABLED: 'false',
      UPDATE_CHECK_REPO: 'off',
      BACKUP_DIR: 'test-results/stress-backups',
      UPLOADS_DIR: 'test-results/stress-uploads',
    },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  child.stderr!.on('data', (d: Buffer) => process.stderr.write(`[server] ${d}`));
  return new Promise((resolve, reject) => {
    const deadline = Date.now() + 30_000;
    const poll = async () => {
      try {
        if ((await fetch(`${BASE}/readyz`)).ok) return resolve(child);
      } catch {
        /* not up yet */
      }
      if (Date.now() > deadline) return reject(new Error('server did not start'));
      setTimeout(() => void poll(), 300);
    };
    void poll();
  });
}

// ─── HTTP ──────────────────────────────────────────────────────────────────────────────────────────────
type Session = { cookie: string };
async function call(path: string, init: RequestInit & { session?: Session } = {}) {
  const headers = new Headers(init.headers);
  if (init.session) headers.set('cookie', init.session.cookie);
  if (init.method && init.method !== 'GET') headers.set('origin', BASE);
  return fetch(`${BASE}${path}`, { ...init, headers });
}
async function json(path: string, body: unknown, session?: Session, method = 'POST') {
  return call(path, {
    method,
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
    ...(session ? { session } : {}),
  });
}
async function login(username: string, secret?: Buffer): Promise<Session> {
  const res = await json('/api/auth/login', { identifier: username, password: PASSWORD });
  const cookie = res.headers.get('set-cookie')!.split(';')[0]!;
  const session = { cookie };
  if (secret) {
    const r2 = await json('/api/auth/2fa', { code: totpCode(secret, new Date()) }, session);
    session.cookie = r2.headers.get('set-cookie')?.split(';')[0] ?? cookie;
  }
  return session;
}

// ─── Load ──────────────────────────────────────────────────────────────────────────────────────────────
interface Result {
  scenario: string;
  concurrency: number;
  requests: number;
  rps: number;
  p50: number;
  p95: number;
  p99: number;
  max: number;
  errors: Record<string, number>;
}

async function load(scenario: string, concurrency: number, seconds: number, one: (i: number) => Promise<Response>) {
  const times: number[] = [];
  const errors: Record<string, number> = {};
  const end = performance.now() + seconds * 1000;
  let n = 0;
  const worker = async () => {
    while (performance.now() < end) {
      const i = n++;
      const t0 = performance.now();
      try {
        const res = await one(i);
        await res.arrayBuffer();
        if (res.status >= 400) errors[res.status] = (errors[res.status] ?? 0) + 1;
      } catch (e) {
        const key = e instanceof Error ? e.message.slice(0, 40) : 'error';
        errors[key] = (errors[key] ?? 0) + 1;
      }
      times.push(performance.now() - t0);
    }
  };
  const started = performance.now();
  await Promise.all(Array.from({ length: concurrency }, worker));
  const elapsed = (performance.now() - started) / 1000;
  times.sort((a, b) => a - b);
  const q = (p: number) => Math.round(times[Math.min(times.length - 1, Math.floor(p * times.length))] ?? 0);
  const r: Result = {
    scenario,
    concurrency,
    requests: times.length,
    rps: Math.round(times.length / elapsed),
    p50: q(0.5),
    p95: q(0.95),
    p99: q(0.99),
    max: Math.round(times.at(-1) ?? 0),
    errors,
  };
  const errs = Object.entries(errors)
    .map(([k, v]) => `${k}×${v}`)
    .join(' ');
  console.log(
    `${scenario.padEnd(34)} c=${String(concurrency).padStart(3)}  ${String(r.rps).padStart(5)} req/s  p50 ${String(r.p50).padStart(5)}  p95 ${String(r.p95).padStart(5)}  p99 ${String(r.p99).padStart(5)}  max ${String(r.max).padStart(5)} ms  ${errs}`,
  );
  return r;
}

async function serverMemoryMb(child: ChildProcess): Promise<number | null> {
  // Windows: tasklist; elsewhere: /proc.
  try {
    if (process.platform === 'win32') {
      const { execFileSync } = await import('node:child_process');
      const out = execFileSync('tasklist', ['/FI', `PID eq ${child.pid}`, '/FO', 'CSV', '/NH'], { encoding: 'utf8' });
      const kb = Number(out.split('","')[4]?.replace(/[^\d]/g, ''));
      return Math.round(kb / 1024);
    }
    const { readFileSync } = await import('node:fs');
    const rss = /VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${child.pid}/status`, 'utf8'))?.[1];
    return rss ? Math.round(Number(rss) / 1024) : null;
  } catch {
    return null;
  }
}

async function main() {
  console.log(`Preparo ${dbName}: ${USERS} utenti, ${HEAVY_PLACES} luoghi per l'utente pesante…`);
  const seed = await prepareDatabase();
  console.log(`  ${seed.total} luoghi inseriti.`);
  const server = await startServer();
  const results: Result[] = [];
  const memory: Array<{ after: string; mb: number | null }> = [{ after: 'start', mb: await serverMemoryMb(server) }];
  try {
    const heavy = await login('stress1');
    const lights = await Promise.all(Array.from({ length: USERS - 2 }, (_, i) => login(`stress${i + 2}`)));
    const admin = await login('stress0', seed.secret);
    const firstPage = (await (await call('/api/places?limit=30', { session: heavy })).json()) as {
      items: Array<{ id: string }>;
    };
    const ids = firstPage.items.map((p) => p.id);
    const photo = await sharp({ create: { width: 3000, height: 2000, channels: 3, background: '#e8571f' } })
      .jpeg({ quality: 85 })
      .toBuffer();

    const scenarios: Array<[string, number[], (i: number) => Promise<Response>]> = [
      ['GET /healthz (baseline)', [1, 50], () => call('/healthz')],
      ['GET / (app shell)', [50], () => call('/')],
      ['GET /api/auth/me', [10, 50], () => call('/api/auth/me', { session: heavy })],
      ['luoghi: prima pagina (5000)', [1, 10, 50], () => call('/api/places', { session: heavy })],
      ['luoghi: prima pagina (200, 18 utenti)', [10, 50], (i) => call('/api/places', { session: pick(lights, i) })],
      ['luoghi: ricerca "pizza"', [1, 10, 50], () => call('/api/places?q=pizza', { session: heavy })],
      ['luoghi: ricerca rara "arrosticini 4"', [10], () => call('/api/places?q=arrosticini%204', { session: heavy })],
      [
        'luoghi: filtri + voto + ordine',
        [10, 50],
        () => call('/api/places?status=visited&minRating=4&city=Napoli&sort=rating', { session: heavy }),
      ],
      ['luoghi: pagina profonda (offset 4800)', [10], () => call('/api/places?offset=4800', { session: heavy })],
      ['luoghi: elenco città', [10], () => call('/api/places/cities', { session: heavy })],
      [
        'luoghi: simili mentre scrivi',
        [10],
        () => call('/api/places/similar?name=pizzeria%20pizza', { session: heavy }),
      ],
      ['luoghi: dettaglio', [10, 50], (i) => call(`/api/places/${pick(ids, i)}`, { session: heavy })],
      ['categorie', [10], () => call('/api/categories', { session: heavy })],
      [
        'luoghi: crea',
        [1, 10],
        (i) =>
          json(
            '/api/places',
            { name: `Nuovo ${i}`, categoryId: seed.categoryId, status: 'to_visit', city: 'Roma' },
            pick(lights, i),
          ),
      ],
      [
        'luoghi: spunta (cambio stato)',
        [10],
        (i) => json(`/api/places/${pick(ids, i)}/visits`, { rating: ((i % 10) + 1) / 2 }, heavy, 'POST'),
      ],
      ['admin: riepilogo', [5], () => call('/api/admin/summary', { session: admin })],
      ['admin: utenti', [5], () => call('/api/admin/users', { session: admin })],
      ['admin: registro attività', [5], () => call('/api/admin/audit', { session: admin })],
      [
        'login (Argon2id)',
        [1, 5, 20],
        (i) => json('/api/auth/login', { identifier: `stress${(i % 18) + 2}`, password: PASSWORD }),
      ],
    ];
    for (const [name, levels, fn] of scenarios) {
      for (const c of levels) results.push(await load(name, c, SECONDS, fn));
    }
    memory.push({ after: 'read/write scenarios', mb: await serverMemoryMb(server) });

    // Photos: sharp is the most expensive thing the server does. A place per upload, 5 photos each (under the limit).
    const targets: string[] = [];
    for (let i = 0; i < 200; i++) {
      const r = await json(
        '/api/places',
        { name: `Foto ${i}`, categoryId: seed.categoryId, status: 'to_visit' },
        heavy,
      );
      targets.push(((await r.json()) as { id: string }).id);
    }
    // One counter across the concurrency levels: each level starts from fresh places, never from full ones.
    let uploads = 0;
    const upload = () => {
      const form = new FormData();
      form.append('file', new Blob([new Uint8Array(photo)], { type: 'image/jpeg' }), 'foto.jpg');
      return call(`/api/places/${targets[Math.floor(uploads++ / 5) % targets.length]}/photos`, {
        method: 'POST',
        body: form,
        session: heavy,
      });
    };
    for (const c of [1, 4, 16]) results.push(await load('foto: carica 3000×2000 JPEG', c, SECONDS, upload));
    memory.push({ after: 'photo uploads', mb: await serverMemoryMb(server) });

    // Mixed traffic while a backup runs (pg_dump + age on the same machine). Backups need a fresh re-authentication.
    const reauth = await json(
      '/api/auth/reauth',
      { password: PASSWORD, code: totpCode(seed.secret, new Date()) },
      admin,
    );
    admin.cookie = reauth.headers.get('set-cookie')?.split(';')[0] ?? admin.cookie;
    const backup = json('/api/admin/backups/run', {}, admin);
    results.push(
      await load('luoghi durante un backup', 20, SECONDS, () => call('/api/places?q=pizza', { session: heavy })),
    );
    console.log(`  re-autenticazione: HTTP ${reauth.status}, backup: HTTP ${(await backup).status}`);
    memory.push({ after: 'end', mb: await serverMemoryMb(server) });
  } finally {
    server.kill();
  }
  console.log('Memoria del server (MB):', memory.map((m) => `${m.after}=${m.mb ?? '?'}`).join(', '));
  mkdirSync('test-results', { recursive: true });
  writeFileSync('test-results/stress.json', JSON.stringify({ seconds: SECONDS, results, memory }, null, 2));
}

await main();
process.exit(0);
