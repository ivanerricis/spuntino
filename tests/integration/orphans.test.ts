import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { eq, sql } from 'drizzle-orm';
import postgres from 'postgres';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAdmin } from '../../src/server/auth/users';
import { LOCK_SQL } from '../../src/server/backup/lock';
import { createDatabase } from '../../src/server/db/client';
import { runMigrations } from '../../src/server/db/migrate';
import { appSettings, categories, placePhotos, placeVisits, places, users } from '../../src/server/db/schema';
import { runMaintenance } from '../../src/server/maintenance';
import { quarantineDir, sweepOrphanFiles } from '../../src/server/media/orphans';
import { testDatabaseUrl } from './helpers/db';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const key = () => randomBytes(16).toString('hex');

/** On a database of its own: the sweep takes the backup lock, which other suites hold at times. */
describe.skipIf(!testDatabaseUrl)('files the database no longer knows', () => {
  const dbName = `spuntino_orphans_${randomBytes(4).toString('hex')}_test`;
  let database: ReturnType<typeof createDatabase>;
  let root: string;
  let uploads: string;
  let userId: string;
  let placeId: string;
  const logger = { info: vi.fn(), warn: vi.fn() };
  const now = new Date();

  beforeAll(async () => {
    const admin = postgres(testDatabaseUrl!, { max: 1, onnotice: () => {} });
    await admin.unsafe(`CREATE DATABASE "${dbName}"`);
    await admin.end();
    const u = new URL(testDatabaseUrl!);
    u.pathname = `/${dbName}`;
    await runMigrations(u.toString());
    database = createDatabase(u.toString(), { max: 3 });
    const { username } = await createAdmin(database.db, 'orfani');
    const [user] = await database.db.select({ id: users.id }).from(users).where(eq(users.username, username));
    userId = user!.id;
    const [category] = await database.db.select({ id: categories.id }).from(categories).limit(1);
    const [place] = await database.db
      .insert(places)
      // In the trash: its photos are still known.
      .values({ userId, categoryId: category!.id, name: 'x', nameNormalized: 'x', deletedAt: now })
      .returning({ id: places.id });
    placeId = place!.id;
  }, 60_000);

  afterAll(async () => {
    await database?.close();
    const admin = postgres(testDatabaseUrl!, { max: 1, onnotice: () => {} });
    await admin.unsafe(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
    await admin.end();
  }, 60_000);

  beforeEach(async () => {
    vi.clearAllMocks();
    root = await mkdtemp(path.join(os.tmpdir(), 'spuntino-orphans-'));
    uploads = path.join(root, 'uploads');
    await mkdir(uploads);
    await database.db.delete(placePhotos);
    await database.db.delete(placeVisits);
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  /** A file under uploads, `age` old. */
  const put = async (rel: string, age = 2 * DAY) => {
    const file = path.join(uploads, rel);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, rel);
    const when = new Date(now.getTime() - age);
    await utimes(file, when, when);
    return rel;
  };
  const photo = async () => {
    const k = key();
    await database.db.insert(placePhotos).values({ placeId, fileKey: k, width: 1, height: 1, sizeBytes: 1 });
    return [await put(`places/${placeId}/${k}.webp`), await put(`places/${placeId}/${k}.thumb.webp`)];
  };
  const here = (rel: string) => existsSync(path.join(uploads, rel));
  const quarantined = (rel: string, day = now) =>
    existsSync(path.join(quarantineDir(uploads), day.toISOString().slice(0, 10), rel));
  const sweep = (at = now) => sweepOrphanFiles(database.db, uploads, at, logger);

  it('moves what no row refers to, keeping the path, and leaves everything else', async () => {
    const receipt = key();
    const avatar = key();
    const rating = key();
    await database.db.insert(placeVisits).values({
      placeId,
      visitedOn: '2026-12-01',
      rating: 8,
      receiptKey: receipt,
      receiptWidth: 1,
      receiptHeight: 1,
      receiptSize: 1,
    });
    await database.db
      .update(users)
      .set({ avatarKind: 'photo', avatarKey: avatar, ratingImageKey: rating })
      .where(eq(users.id, userId));
    const known = [
      ...(await photo()),
      await put(`places/${placeId}/receipt-${receipt}.webp`),
      await put(`places/${placeId}/receipt-${receipt}.thumb.webp`),
      await put(`avatars/${userId}/${avatar}.webp`),
      await put(`avatars/${userId}/rating-${rating}.webp`),
    ];
    const unknown = [
      await put(`places/${placeId}/${key()}.webp`),
      await put(`places/${randomUUID()}/receipt-${key()}.thumb.webp`),
      await put(`places/${placeId}/${key()}.webp.0123456789ab.tmp`),
      await put(`avatars/${userId}/${key()}.webp`),
      await put(`avatars/${randomUUID()}/rating-${key()}.webp`),
    ];
    // Too young (an upload in progress), and things this app never writes.
    const left = [
      await put(`places/${placeId}/${key()}.webp`, HOUR),
      await put(`places/${placeId}/holiday.jpg`),
      await put(`places/not-a-place/${key()}.webp`),
      await put(`other/${key()}.webp`),
      await put(`${key()}.webp`),
    ];
    // A link, to a folder outside: not followed.
    const outside = path.join(root, 'outside');
    await mkdir(outside);
    const theirs = `${key()}.webp`;
    await writeFile(path.join(outside, theirs), 'x');
    const old = new Date(now.getTime() - 3 * DAY);
    await utimes(path.join(outside, theirs), old, old);
    await symlink(outside, path.join(uploads, 'places', randomUUID()), 'junction');

    expect(await sweep()).toBe(unknown.length);
    for (const rel of unknown) expect([rel, here(rel), quarantined(rel)]).toEqual([rel, false, true]);
    for (const rel of [...known, ...left]) expect([rel, here(rel)]).toEqual([rel, true]);
    expect(await readdir(outside)).toEqual([theirs]);
    expect(logger.info).toHaveBeenCalledWith(expect.objectContaining({ moved: unknown.length }), expect.any(String));
    await database.db.update(users).set({ avatarKind: 'initials', avatarKey: null, ratingImageKey: null });
  });

  it('deletes a quarantine folder only after 7 full days', async () => {
    await photo();
    const rel = await put(`places/${placeId}/${key()}.webp`);
    await sweep();
    // Folders that are not ours stay.
    await mkdir(path.join(quarantineDir(uploads), 'keep-me'));
    await mkdir(path.join(quarantineDir(uploads), '2000-99-99'));
    const midnight = new Date(`${now.toISOString().slice(0, 10)}T00:00:00Z`).getTime();
    await sweep(new Date(midnight + 8 * DAY - 1000));
    expect(quarantined(rel)).toBe(true);
    await sweep(new Date(midnight + 8 * DAY));
    expect(quarantined(rel)).toBe(false);
    expect((await readdir(quarantineDir(uploads))).sort()).toEqual(['2000-99-99', 'keep-me']);
  });

  it('moves nothing when the database knows none of the files', async () => {
    const rel = await put(`places/${placeId}/${key()}.webp`);
    expect(await sweep()).toBe(0);
    expect(here(rel)).toBe(true);
    expect(logger.warn).toHaveBeenCalled();
  });

  it('moves nothing when most files are unknown and they are many', async () => {
    await photo();
    const unknown: string[] = [];
    for (let i = 0; i < 21; i++) unknown.push(await put(`places/${placeId}/${key()}.webp`));
    expect(await sweep()).toBe(0);
    expect(unknown.every(here)).toBe(true);
    expect(logger.warn).toHaveBeenCalledWith({ unknown: 21, files: 23 }, expect.any(String));
    // Twenty are still believable.
    await rm(path.join(uploads, unknown.pop()!));
    expect(await sweep()).toBe(20);
  });

  it('waits while a restore left its folders, a backup holds the lock or the app is in maintenance', async () => {
    await photo();
    const rel = await put(`places/${placeId}/${key()}.webp`);
    for (const name of ['uploads.pre-restore-1', '.spuntino-restore-1']) {
      await mkdir(path.join(root, name));
      expect(await sweep()).toBe(0);
      await rm(path.join(root, name), { recursive: true });
    }
    await database.db.transaction(async (tx) => {
      await tx.execute(LOCK_SQL);
      expect(await sweep()).toBe(0);
    });
    await database.db.update(appSettings).set({ maintenanceSince: now }).where(eq(appSettings.id, 1));
    expect(await sweep()).toBe(0);
    await database.db.update(appSettings).set({ maintenanceSince: null }).where(eq(appSettings.id, 1));
    expect(here(rel)).toBe(true);
    expect(await sweep()).toBe(1);
  });

  it('is part of the maintenance only for a named folder, and its failure is just logged', async () => {
    await photo();
    const rel = await put(`places/${placeId}/${key()}.webp`);
    expect((await runMaintenance(database.db, now)).orphans).toBe(0);
    expect((await runMaintenance(database.db, now, uploads, logger)).orphans).toBe(1);
    expect(quarantined(rel)).toBe(true);
    // A row no path can be made of: nothing is moved.
    await database.db.execute(sql`update place_photos set file_key = '../x'`);
    const other = await put(`places/${placeId}/${key()}.webp`);
    expect((await runMaintenance(database.db, now, uploads, logger)).orphans).toBe(0);
    expect(here(other)).toBe(true);
    expect(logger.warn).toHaveBeenCalledWith(expect.anything(), 'controllo dei file non collegati non riuscito');
  });

  it('a quarantine that cannot be written leaves the files where they are', async () => {
    await photo();
    const rel = await put(`places/${placeId}/${key()}.webp`);
    // A file in place of the folder.
    await writeFile(quarantineDir(uploads), 'x');
    expect(await sweep()).toBe(0);
    expect(here(rel)).toBe(true);
    expect(logger.warn).toHaveBeenCalledWith({ err: expect.any(Error), left: 1 }, 'file non collegati non spostati');
  });
});
