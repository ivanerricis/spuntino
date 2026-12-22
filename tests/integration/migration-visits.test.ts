import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { findMigrationsDir, runMigrations } from '../../src/server/db/migrate';
import { testDatabaseUrl } from './helpers/db';

/**
 * Migration 0009 (visits) on a database that already has data: every visited place becomes a place with
 * one visit (rating x2 in half stars), its review moves to the visit and its photos follow the visit.
 */
describe.skipIf(!testDatabaseUrl)('migration 0009_visits on existing data', { timeout: 60_000 }, () => {
  const dbName = 'spuntino_migration_visits_test';
  let url: string;
  let sql: postgres.Sql;
  let partial: string;

  beforeAll(async () => {
    const admin = postgres(testDatabaseUrl!, { max: 1, onnotice: () => {} });
    try {
      await admin`select pg_advisory_lock(hashtext('spuntino:test:create-migration-db'))`;
      await admin.unsafe(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
      await admin.unsafe(`CREATE DATABASE "${dbName}"`);
      await admin`select pg_advisory_unlock(hashtext('spuntino:test:create-migration-db'))`;
    } finally {
      await admin.end();
    }
    const u = new URL(testDatabaseUrl!);
    u.pathname = `/${dbName}`;
    url = u.toString();

    // A copy of drizzle/ with the journal cut before 0009: the state of a 1.2 installation.
    const full = findMigrationsDir();
    partial = await mkdtemp(path.join(tmpdir(), 'spuntino-migrations-'));
    await cp(full, partial, { recursive: true });
    const journalFile = path.join(partial, 'meta', '_journal.json');
    const journal = JSON.parse(await readFile(journalFile, 'utf8')) as { entries: { tag: string }[] };
    journal.entries = journal.entries.filter((e) => e.tag < '0009');
    await writeFile(journalFile, JSON.stringify(journal));
    await runMigrations(url, partial);
    sql = postgres(url, { max: 1, onnotice: () => {} });
  }, 60_000);

  afterAll(async () => {
    await sql?.end({ timeout: 5 });
    if (partial) await rm(partial, { recursive: true, force: true });
    const admin = postgres(testDatabaseUrl!, { max: 1, onnotice: () => {} });
    await admin.unsafe(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`).catch(() => undefined);
    await admin.end();
  });

  it('converts visited places to one visit each and keeps the to-visit ones as they are', async () => {
    const [user] = await sql<{ id: string }[]>`
      insert into users (id, username, password_hash) values (gen_random_uuid(), 'migrazione', 'x') returning id`;
    const [cat] = await sql<{ id: string }[]>`select id from categories where parent_id is not null limit 1`;

    const userId = user!.id;
    const categoryId = cat!.id;
    const place = async (o: {
      name: string;
      status: 'to_visit' | 'visited';
      rating?: number;
      review?: string;
      visitedOn?: string;
      deletedAt?: string;
    }) => {
      const [row] = await sql<{ id: string }[]>`
        insert into places (id, user_id, category_id, name, name_normalized, status, rating, review, visited_on, deleted_at,
                            created_at, updated_at)
        values (gen_random_uuid(), ${userId}, ${categoryId}, ${o.name}, ${o.name.toLowerCase()}, ${o.status},
                ${o.rating ?? null}, ${o.review ?? null}, ${o.visitedOn ?? null}, ${o.deletedAt ?? null},
                '2024-01-01T10:00:00Z', '2024-06-01T10:00:00Z')
        returning id`;
      return row!.id;
    };
    const photo = async (placeId: string, key: string) => {
      await sql`insert into place_photos (id, place_id, file_key, width, height, size_bytes, sort_order)
                values (gen_random_uuid(), ${placeId}, ${key}, 10, 10, 100, 0)`;
    };

    const todo = await place({ name: 'Da provare', status: 'to_visit', review: 'Consigliato da Anna' });
    const full = await place({
      name: 'Completo',
      status: 'visited',
      rating: 4,
      review: 'Ottimo',
      visitedOn: '2024-05-01',
    });
    const bare = await place({ name: 'Essenziale', status: 'visited', rating: 1 });
    const trashed = await place({
      name: 'Nel cestino',
      status: 'visited',
      rating: 5,
      review: 'Addio',
      visitedOn: '2023-02-02',
      deletedAt: '2024-06-02T10:00:00Z',
    });
    await photo(todo, 'a'.repeat(32));
    await photo(full, 'b'.repeat(32));
    await photo(full, 'c'.repeat(32));
    await photo(trashed, 'd'.repeat(32));

    await runMigrations(url); // applies 0009 on top

    const placeOf = async (id: string) =>
      (
        await sql`select status, rating, notes, visit_count, visited_on::text as visited_on from places where id = ${id}`
      )[0]!;
    const visitsOf = async (id: string) =>
      sql`select id, rating, review, visited_on::text as visited_on, spent_cents, currency, receipt_key,
                 created_at::text as created_at
          from place_visits where place_id = ${id}`;

    // still to visit: nothing converted, the old review is now the notes
    expect(await placeOf(todo)).toMatchObject({
      status: 'to_visit',
      rating: null,
      notes: 'Consigliato da Anna',
      visit_count: 0,
      visited_on: null,
    });
    expect(await visitsOf(todo)).toEqual([]);

    // visited: one visit with the review, the rating in half stars; the place keeps the average (the same)
    expect(await placeOf(full)).toMatchObject({
      status: 'visited',
      rating: 8,
      notes: null,
      visit_count: 1,
      visited_on: '2024-05-01',
    });
    const [visit] = await visitsOf(full);
    expect(await visitsOf(full)).toHaveLength(1);
    expect(visit).toMatchObject({
      rating: 8,
      review: 'Ottimo',
      visited_on: '2024-05-01',
      spent_cents: null,
      currency: null,
      receipt_key: null,
    });
    expect(visit!.created_at).toContain('2024-06-01');

    expect(await placeOf(bare)).toMatchObject({ rating: 2, visit_count: 1, visited_on: null, notes: null });
    expect(await visitsOf(bare)).toMatchObject([{ rating: 2, review: null, visited_on: null }]);

    // trashed places convert too
    expect(await placeOf(trashed)).toMatchObject({ rating: 10, visit_count: 1, visited_on: '2023-02-02' });
    expect(await visitsOf(trashed)).toMatchObject([{ rating: 10, review: 'Addio' }]);

    // photos of visited places now belong to their visit; the others stay the place's own
    const photos = await sql<
      { place_id: string; visit_id: string | null }[]
    >`select place_id, visit_id from place_photos`;
    expect(photos.filter((p) => p.place_id === full).map((p) => p.visit_id)).toEqual([visit!.id, visit!.id]);
    expect(photos.find((p) => p.place_id === todo)!.visit_id).toBeNull();
    expect(photos.find((p) => p.place_id === trashed)!.visit_id).toBe((await visitsOf(trashed))[0]!.id);

    // the new constraints are in force
    await expect(sql`update places set visit_count = 0 where id = ${full}`).rejects.toMatchObject({
      constraint_name: 'places_visit_count_status',
    });
    await expect(sql`update places set rating = 11 where id = ${full}`).rejects.toMatchObject({
      constraint_name: 'places_rating_by_status',
    });
    await expect(
      sql`insert into place_visits (id, place_id, rating, spent_cents) values (gen_random_uuid(), ${full}, 5, 100)`,
    ).rejects.toMatchObject({ constraint_name: 'place_visits_spent_currency' });
    // deleting a visit takes its photos along (cascade)
    await sql`delete from place_visits where id = ${visit!.id}`;
    expect(await sql`select 1 from place_photos where place_id = ${full}`).toHaveLength(0);
  });
});
