import { and, eq, isNull, sql } from 'drizzle-orm';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, withoutTimeLimit } from '../../src/server/db/client';
import { dbErrorCode } from '../../src/server/http/errors';
import { runMigrations } from '../../src/server/db/migrate';
import { categories, places, sessions, userPreferences, users } from '../../src/server/db/schema';
import { placeSearchText } from '../../src/server/text';

const url = process.env.TEST_DATABASE_URL;
if (process.env.CI && !url) throw new Error('TEST_DATABASE_URL is required in CI');

/** Safety net: this suite wipes the database, so it only runs on one whose name ends in _test. */
function assertTestDatabase(u: string) {
  const name = new URL(u).pathname.slice(1);
  if (!name.endsWith('_test')) throw new Error(`Refusing to wipe "${name}": name must end in _test`);
}

describe.skipIf(!url)('database (PostgreSQL)', () => {
  let database: ReturnType<typeof createDatabase>;
  let db: ReturnType<typeof createDatabase>['db'];

  beforeAll(async () => {
    assertTestDatabase(url!);
    const admin = postgres(url!, { max: 1, onnotice: () => {} });
    await admin.unsafe('DROP SCHEMA IF EXISTS drizzle CASCADE; DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await admin.end();
    await runMigrations(url!);
    database = createDatabase(url!, { max: 2 });
    db = database.db;
  }, 60_000);

  afterAll(async () => {
    await database?.close();
  });

  const mkUser = async (username: string) =>
    (await db.insert(users).values({ username, passwordHash: 'argon2id-placeholder' }).returning())[0]!;
  const subcategory = async (slug: string) =>
    (
      await db
        .select()
        .from(categories)
        .where(and(eq(categories.slug, slug), isNull(categories.ownerId)))
    )[0]!;

  /** Expects a PostgreSQL error with the given constraint or SQLSTATE. */
  async function rejects(p: Promise<unknown>, match: string) {
    const err = (await p.then(
      () => null,
      (e: unknown) => e,
    )) as { cause?: { constraint_name?: string; code?: string } } | null;
    expect(err, `expected failure "${match}"`).not.toBeNull();
    const cause = err!.cause ?? (err as { constraint_name?: string; code?: string });
    expect([cause.constraint_name, cause.code]).toContain(match);
  }

  it('applies migrations idempotently and answers the readiness ping', async () => {
    await runMigrations(url!);
    expect(await database.ping()).toBe(true);
    const ext = await db.execute(sql`select 1 from pg_extension where extname = 'pg_trgm'`);
    expect(ext.length).toBe(1);
  });

  it('seeds "Cibo" with 15 common subcategories and the settings rows', async () => {
    const cibo = (await db.select().from(categories).where(eq(categories.slug, 'cibo')))[0]!;
    expect(cibo.parentId).toBeNull();
    const subs = await db.select().from(categories).where(eq(categories.parentId, cibo.id));
    expect(subs).toHaveLength(15);
    expect(subs.every((s) => s.nameKey?.startsWith('categories.'))).toBe(true);
    const [b] = await db.execute(sql`select keep_last from backup_settings`);
    expect(b).toMatchObject({ keep_last: 7 });
    const [a] = await db.execute(sql`select map_tile_url from app_settings`);
    expect(String(a!.map_tile_url)).toContain('{z}/{x}/{y}');
  });

  it('enforces the username format and uniqueness', async () => {
    await mkUser('mario.rossi');
    await rejects(mkUser('mario.rossi'), 'users_username_uq');
    await rejects(mkUser('Mario'), 'users_username_format');
    await rejects(mkUser('ab'), 'users_username_format');
  });

  it('enforces rating rules by status', async () => {
    const u = await mkUser('rating.rules');
    const cat = await subcategory('pizzeria');
    const base = { userId: u.id, categoryId: cat.id, name: 'Da Gino', nameNormalized: 'da gino' };
    await rejects(db.insert(places).values({ ...base, status: 'visited' }), 'places_rating_by_status');
    await rejects(
      db.insert(places).values({ ...base, status: 'visited', rating: 11, visitCount: 1 }),
      'places_rating_by_status',
    );
    await rejects(db.insert(places).values({ ...base, status: 'visited', rating: 5 }), 'places_visit_count_status');
    await rejects(
      db.insert(places).values({ ...base, status: 'to_visit', visitCount: 1 }),
      'places_visit_count_status',
    );
    await rejects(db.insert(places).values({ ...base, status: 'to_visit', rating: 3 }), 'places_rating_by_status');
    await rejects(
      db.insert(places).values({ ...base, status: 'to_visit', visitedOn: '2026-12-01' }),
      'places_visited_on_only_if_visited',
    );
    await rejects(db.insert(places).values({ ...base, lat: 45 }), 'places_coords_pair');
    await rejects(db.insert(places).values({ ...base, lat: 95, lng: 9 }), 'places_coords_range');
    await rejects(db.insert(places).values({ ...base, notes: 'x'.repeat(5001) }), 'places_notes_len');
    const [ok] = await db
      .insert(places)
      .values({ ...base, status: 'visited', rating: 10, visitCount: 1, visitedOn: '2026-12-01', lat: 45.4, lng: 9.19 })
      .returning();
    expect(ok!.id).toMatch(/^[0-9a-f-]{8}-[0-9a-f]{4}-7/);
  });

  it('blocks deleting a category in use and allows archiving it', async () => {
    const u = await mkUser('category.rules');
    const cibo = (await db.select().from(categories).where(eq(categories.slug, 'cibo')))[0]!;
    const [mine] = await db
      .insert(categories)
      .values({ parentId: cibo.id, ownerId: u.id, name: 'Kebab', slug: 'kebab', icon: 'BowlFood' })
      .returning();
    await db.insert(places).values({ userId: u.id, categoryId: mine!.id, name: 'K', nameNormalized: 'k' });
    await rejects(db.delete(categories).where(eq(categories.id, mine!.id)), '23503');
    await db.update(categories).set({ archivedAt: new Date() }).where(eq(categories.id, mine!.id));
    // Same slug is allowed for another user's personal subcategory, not twice for the same user.
    const other = await mkUser('category.other');
    await db.insert(categories).values({ parentId: cibo.id, ownerId: other.id, name: 'Kebab', slug: 'kebab' });
    await rejects(
      db.insert(categories).values({ parentId: cibo.id, ownerId: u.id, name: 'Kebab 2', slug: 'kebab' }),
      'categories_personal_slug_uq',
    );
    // A personal category cannot be a macro-category.
    await rejects(
      db.insert(categories).values({ ownerId: u.id, name: 'Mia macro', slug: 'mia-macro' }),
      'categories_personal_is_sub',
    );
  });

  it('finds places by any part of name, city or notes through the trigram index', async () => {
    const u = await mkUser('search.user');
    const cat = await subcategory('gelateria');
    const rows = [
      { name: 'Gelateria Già', city: 'Bologna', review: 'Pistacchio strepitoso' },
      { name: 'Il Cono', city: 'Torino', review: null },
    ].map((f) => ({
      userId: u.id,
      categoryId: cat.id,
      name: f.name,
      nameNormalized: f.name.toLowerCase(),
      city: f.city,
      notes: f.review,
      searchText: placeSearchText({ ...f, notes: f.review }),
    }));
    await db.insert(places).values(rows);
    const find = (q: string) =>
      db
        .select({ name: places.name })
        .from(places)
        .where(and(eq(places.userId, u.id), sql`${places.searchText} ilike ${'%' + q + '%'}`));
    expect(await find('stacch')).toEqual([{ name: 'Gelateria Già' }]);
    expect(await find('gia')).toEqual([{ name: 'Gelateria Già' }]);
    expect(await find('torin')).toEqual([{ name: 'Il Cono' }]);
    // With few rows the planner may prefer a seq scan: check that the trigram index exists.
    const idx = await db.execute(sql`select indexdef from pg_indexes where indexname = 'places_search_trgm_idx'`);
    expect(String(idx[0]!.indexdef)).toContain('gin_trgm_ops');
  });

  it('keeps trashed places until purged and cascades a user purge', async () => {
    const u = await mkUser('purge.user');
    const cat = await subcategory('pub');
    const [p] = await db
      .insert(places)
      .values({ userId: u.id, categoryId: cat.id, name: 'Pub', nameNormalized: 'pub' })
      .returning();
    await db.update(places).set({ deletedAt: new Date() }).where(eq(places.id, p!.id));
    expect(await db.select().from(places).where(eq(places.id, p!.id))).toHaveLength(1);
    await db.insert(userPreferences).values({ userId: u.id, accent: 'custom', accentCustom: '#12ab34' });
    await db.insert(sessions).values({
      id: 'a'.repeat(64),
      userId: u.id,
      idleExpiresAt: new Date(Date.now() + 1000),
      absoluteExpiresAt: new Date(Date.now() + 1000),
    });
    await db.delete(users).where(eq(users.id, u.id));
    expect(await db.select().from(places).where(eq(places.userId, u.id))).toHaveLength(0);
    expect(await db.select().from(sessions).where(eq(sessions.userId, u.id))).toHaveLength(0);
    expect(await db.select().from(userPreferences).where(eq(userPreferences.userId, u.id))).toHaveLength(0);
  });

  it('readiness ping fails fast when the database does not answer', async () => {
    const dead = createDatabase('postgres://nobody:x@127.0.0.1:9/none_test', { max: 1 });
    const started = Date.now();
    expect(await dead.ping(500)).toBe(false);
    expect(Date.now() - started).toBeLessThan(5000);
    await dead.close();
  });

  it('stops a statement that takes too long, unless the transaction asked for more time', async () => {
    const limited = createDatabase(url!, { max: 1, statementTimeoutMs: 200 });
    try {
      const err = await limited.db.execute(sql`select pg_sleep(5)`).then(
        () => null,
        (e: unknown) => e,
      );
      expect(dbErrorCode(err)).toBe('57014');
      await limited.db.transaction(async (tx) => {
        await withoutTimeLimit(tx);
        await tx.execute(sql`select pg_sleep(0.4)`);
      });
      // Only for that transaction: the connection goes back to its limit.
      const [row] = await limited.db.execute(sql`show statement_timeout`);
      expect(row).toEqual({ statement_timeout: '200ms' });
    } finally {
      await limited.close();
    }
  });

  it('validates appearance preferences', async () => {
    const u = await mkUser('prefs.user');
    await rejects(
      db.insert(userPreferences).values({ userId: u.id, accent: 'custom', accentCustom: 'red' }),
      'prefs_custom_hex',
    );
    await rejects(db.insert(userPreferences).values({ userId: u.id, accent: 'custom' }), 'prefs_custom_iff');
    await rejects(db.insert(userPreferences).values({ userId: u.id, locale: 'fr' }), 'prefs_locale');
  });
});
