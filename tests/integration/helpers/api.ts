import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import type { CategoryDto } from '@shared/categories';
import type { PlaceDto } from '@shared/places';
import type { VisitDto } from '@shared/visits';
import { categories } from '../../../src/server/db/schema';
import type { FetchLike } from '../../../src/server/auth/hibp';
import type { OvertureService } from '../../../src/server/overture/service';
import { codeFor, createUser, enableTotp, makeTestApp, type Agent, type TestApp } from './auth';
import { setupAuthDatabase } from './db';

export interface ApiFixture {
  database: Awaited<ReturnType<typeof setupAuthDatabase>>;
  t: TestApp;
  uploadsDir: string;
  close: () => Promise<void>;
}

/** Real database + app with a temporary uploads directory. */
export async function setupApi(
  opts: {
    geocodeFetch?: FetchLike;
    env?: Record<string, string>;
    overture?: OvertureService;
    /** A database of its own, for suites that run the maintenance with a clock of their own. */
    database?: string;
  } = {},
): Promise<ApiFixture> {
  const database = await setupAuthDatabase(3, opts.database);
  const uploadsDir = await mkdtemp(path.join(tmpdir(), 'spuntino-uploads-'));
  const t = makeTestApp(database.db, {
    env: { UPLOADS_DIR: uploadsDir, ...opts.env },
    ...(opts.geocodeFetch ? { geocodeFetch: opts.geocodeFetch } : {}),
    ...(opts.overture ? { overture: opts.overture } : {}),
  });
  return {
    database,
    t,
    uploadsDir,
    close: async () => {
      await database.close();
      await rm(uploadsDir, { recursive: true, force: true });
    },
  };
}

export async function loginUser(t: TestApp) {
  const u = await createUser(t.db);
  const agent = t.agent();
  const res = await agent.login(u.username);
  // No retry: the status says what went wrong, and a second attempt would hide it.
  if (res.body.step !== 'done') throw new Error(`login failed: ${res.status} ${JSON.stringify(res.body)}`);
  return { ...u, agent };
}

export async function loginAdmin(t: TestApp) {
  const u = await createUser(t.db, { role: 'admin' });
  const agent = t.agent();
  await agent.login(u.username);
  const { secret } = await enableTotp(agent);
  if ((await agent.get('/api/auth/me')).body.step !== 'done') throw new Error('admin not fully logged in');
  return { ...u, agent, secret };
}

/** Re-authenticates (password, plus the TOTP code when a secret is given): sensitive actions are allowed for 10 minutes. */
export async function elevate(agent: Agent, password: string, secret?: string) {
  // A TOTP code is accepted once: move to a fresh 30-second step.
  agent.clock.advance(31_000);
  const body = secret ? { password, code: codeFor(secret, agent.clock.now()) } : { password };
  const res = await agent.post('/api/auth/reauth', body);
  if (res.status !== 200) throw new Error(`reauth failed: ${JSON.stringify(res.body)}`);
}

/** Id of a seeded common subcategory ("pizzeria", "gelateria", ...). */
export async function seededSub(t: TestApp, slug: string): Promise<string> {
  const [row] = await t.db.select({ id: categories.id }).from(categories).where(eq(categories.slug, slug));
  return row!.id;
}

export async function seededMacro(t: TestApp): Promise<string> {
  return seededSub(t, 'cibo');
}

let counter = 0;
/**
 * Body for POST /api/places. Flat visit fields (rating, visitedOn, review, spent, currency) with
 * status 'visited' become `firstVisit`; `review` on a place still to visit is its `notes`.
 */
export function placeBody(categoryId: string, over: Record<string, unknown> = {}) {
  counter += 1;
  const { status, rating, visitedOn, review, spent, currency, ...rest } = over;
  const flat = { rating, visitedOn, review, spent, currency };
  const body: Record<string, unknown> = { name: `Luogo ${counter}`, categoryId, status: status ?? 'to_visit', ...rest };
  if (status === 'visited' && Object.values(flat).some((v) => v !== undefined)) {
    const visit: Record<string, unknown> = { rating: rating ?? 4 };
    for (const [k, v] of Object.entries({ visitedOn, review, spent, currency })) if (v !== undefined) visit[k] = v;
    body.firstVisit = visit;
  } else {
    // Anything else is sent as is (the validation tests rely on it), except `review` which is `notes` here.
    for (const [k, v] of Object.entries({ rating, visitedOn, spent, currency })) if (v !== undefined) body[k] = v;
    if (review !== undefined) body.notes = review;
  }
  return body;
}
/** Body for PUT /api/places/:id: the place's own fields only (no status, no visit). */
export function updateBody(categoryId: string, over: Record<string, unknown> = {}) {
  const { status: _status, firstVisit: _first, ...body } = placeBody(categoryId, over);
  return body;
}

export async function createPlace(agent: Agent, categoryId: string, over: Record<string, unknown> = {}) {
  const res = await agent.post<PlaceDto>('/api/places', placeBody(categoryId, over));
  if (res.status !== 201) throw new Error(`create place failed: ${JSON.stringify(res.body)}`);
  return res.body;
}

/** Adds a visit to a place; returns the updated place and the new visit. */
export async function addVisit(agent: Agent, placeId: string, over: Record<string, unknown> = {}) {
  const res = await agent.post<{ place: PlaceDto; visit: VisitDto }>(`/api/places/${placeId}/visits`, {
    rating: 4,
    ...over,
  });
  if (res.status !== 201) throw new Error(`add visit failed: ${JSON.stringify(res.body)}`);
  return res.body;
}
export async function listCategories(agent: Agent): Promise<CategoryDto[]> {
  return (await agent.get<{ categories: CategoryDto[] }>('/api/categories')).body.categories;
}

/** A real image, built with sharp. EXIF is only ever added to the INPUT, to prove the output has none. */
export async function makeImage(
  format: 'jpeg' | 'png' | 'webp',
  o: { width?: number; height?: number; exif?: boolean; orientation?: number } = {},
): Promise<Buffer> {
  let img = sharp({
    create: { width: o.width ?? 800, height: o.height ?? 400, channels: 3, background: { r: 200, g: 40, b: 40 } },
  });
  if (o.exif) {
    img = img.withExif({
      IFD0: { Make: 'TestCam', Copyright: 'secret' },
      IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '45/1 30/1 0/1', GPSLongitudeRef: 'E', GPSLongitude: '11/1 52/1 0/1' },
    });
  }
  if (o.orientation) img = img.withMetadata({ orientation: o.orientation });
  return img[format]().toBuffer();
}
