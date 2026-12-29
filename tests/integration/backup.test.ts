import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readdir, readFile, rename, rm, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { and, asc, desc, eq, ne, sql } from 'drizzle-orm';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createAdmin } from '../../src/server/auth/users';
import * as archive from '../../src/server/backup/archive';
import { BackupService } from '../../src/server/backup/service';
import { BackupError } from '../../src/server/backup/tools';
import { decrypt } from '../../src/server/auth/secret-box';
import { createDatabase } from '../../src/server/db/client';
import { findMigrationsDir, runMigrations } from '../../src/server/db/migrate';
import {
  appSettings,
  auditLog,
  backupDestinations,
  backupRuns,
  backupSettings,
  categories,
  emailTokens,
  listInvites,
  listMembers,
  listPlaceLinks,
  listPlaces,
  lists,
  overturePlaces,
  overtureRegions,
  placeVisits,
  places,
  sessions,
  updateSettings,
  users,
} from '../../src/server/db/schema';
import { OvertureService } from '../../src/server/overture/service';
import { backupToolsAvailable, pgToolsDocker } from './helpers/backup-tools';
import { testDatabaseUrl } from './helpers/db';

const silent = { info() {}, warn() {}, error() {} };
const enabled = Boolean(testDatabaseUrl) && backupToolsAvailable();

/**
 * Backup → change → restore → compare, on a throwaway database of its own (never the shared test databases:
 * a restore replaces every table). Dropped at the end.
 */
describe.skipIf(!enabled)('backup and restore (real pg_dump, psql, age, tar)', () => {
  const dbName = `spuntino_backup_${randomBytes(4).toString('hex')}_test`;
  let url: string;
  let database: ReturnType<typeof createDatabase>;
  let root: string;
  let service: BackupService;
  let uploadsDir: string;
  let backupDir: string;
  const secretKey = randomBytes(32);

  beforeAll(async () => {
    const admin = postgres(testDatabaseUrl!, { max: 1, onnotice: () => {} });
    await admin.unsafe(`CREATE DATABASE "${dbName}"`);
    await admin.end();
    const u = new URL(testDatabaseUrl!);
    u.pathname = `/${dbName}`;
    url = u.toString();
    await runMigrations(url);
    database = createDatabase(url, { max: 4 });
    root = await mkdtemp(path.join(os.tmpdir(), 'spuntino-backup-test-'));
    uploadsDir = path.join(root, 'lib', 'uploads');
    backupDir = path.join(root, 'backups');
    await mkdir(path.join(uploadsDir, 'places'), { recursive: true });
    service = new BackupService({
      db: database.db,
      logger: silent,
      databaseUrl: url,
      secretKey,
      backupDir,
      uploadsDir,
      dockerContainer: pgToolsDocker,
      overture: new OvertureService({ db: database.db, logger: silent, repo: null }),
    });
  }, 60_000);

  afterAll(async () => {
    await database?.close();
    const admin = postgres(testDatabaseUrl!, { max: 1, onnotice: () => {} });
    await admin.unsafe(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
    await admin.end();
    if (root) await rm(root, { recursive: true, force: true });
  }, 60_000);

  const usernames = async () =>
    (await database.db.select({ u: users.username }).from(users).orderBy(asc(users.username))).map((r) => r.u);

  it('backs up, restores into one transaction and swaps the photos back', async () => {
    const owner = await createAdmin(database.db, 'anna');
    const [owner_] = await database.db.select().from(users).where(eq(users.username, owner.username));
    const [category] = await database.db.select({ id: categories.id }).from(categories).limit(1);
    const [gino] = await database.db
      .insert(places)
      .values({
        userId: owner_!.id,
        categoryId: category!.id,
        name: 'Pizzeria da Gino',
        nameNormalized: 'pizzeria da gino',
        searchText: 'pizzeria da gino',
        status: 'visited',
        rating: 9,
        visitCount: 1,
      })
      .returning({ id: places.id });
    // A visit with a receipt: the table is dumped with the rest, the receipt file travels with the uploads.
    await database.db.insert(placeVisits).values({
      placeId: gino!.id,
      rating: 9,
      spentCents: 1850,
      currency: 'EUR',
      receiptKey: 'a'.repeat(32),
      receiptWidth: 800,
      receiptHeight: 1200,
      receiptSize: 12345,
    });
    // A shared list with its member, place, link and pending invite: new tables, dumped with the rest.
    const at = new Date('2026-05-01T10:00:00Z');
    const [list] = await database.db
      .insert(lists)
      .values({ name: 'Noi due', ownerId: owner_!.id, createdAt: at, updatedAt: at })
      .returning({ id: lists.id });
    await database.db
      .insert(listMembers)
      .values({ listId: list!.id, userId: owner_!.id, shareOpinions: true, lastSeenAt: at, joinedAt: at });
    const [row] = await database.db
      .insert(listPlaces)
      .values({
        listId: list!.id,
        categoryId: category!.id,
        name: 'Da Gino',
        nameNormalized: 'da gino',
        addedBy: owner_!.id,
        createdAt: at,
        updatedAt: at,
      })
      .returning({ id: listPlaces.id });
    await database.db
      .insert(listPlaceLinks)
      .values({ listPlaceId: row!.id, listId: list!.id, userId: owner_!.id, placeId: gino!.id });
    await database.db.insert(listInvites).values({ listId: list!.id, username: 'carla', createdAt: at, expiresAt: at });
    const listTables = async () => ({
      lists: await database.db.select().from(lists),
      members: await database.db.select().from(listMembers),
      places: await database.db.select().from(listPlaces),
      links: await database.db.select().from(listPlaceLinks),
      invites: await database.db.select().from(listInvites),
    });
    const listsBefore = await listTables();
    await writeFile(path.join(uploadsDir, 'places', 'photo.webp'), 'original');
    // Overture venues are left out of the backup; their regions are kept and marked to import again.
    await database.db.insert(overtureRegions).values({
      region: 'IT-34',
      release: '2026-12-16.0',
      count: 1,
      status: 'ok',
      importedAt: new Date(),
    });
    await database.db.insert(overturePlaces).values({
      id: 'aaaaaaaa-backup',
      region: 'IT-34',
      name: 'Da Gino',
      kind: 'amenity:restaurant',
      lat: 45.4,
      lng: 11.9,
      searchText: 'da gino',
    });

    const { runId, done } = await service.backup({ trigger: 'manual', startedBy: owner_!.id });
    const outcome = await done;
    expect(outcome).toMatchObject({ status: 'success', errorCode: null });
    expect(outcome.fileName).toMatch(/^spuntino-\d{8}-\d{6}-manual\.tar\.age$/);
    const files = await readdir(backupDir);
    expect(files).toEqual([outcome.fileName]);
    // Encrypted: no plaintext from the database inside.
    const raw = await readFile(path.join(backupDir, outcome.fileName!));
    expect(raw.subarray(0, 21).toString()).toBe('age-encryption.org/v1');
    expect(raw.includes(Buffer.from('Pizzeria da Gino'))).toBe(false);
    const [run] = await database.db.select().from(backupRuns).where(eq(backupRuns.id, runId));
    expect(run).toMatchObject({ status: 'success', trigger: 'manual' });
    expect(run!.sha256).toMatch(/^[0-9a-f]{64}$/);

    // Change everything after the backup.
    await createAdmin(database.db, 'bruno');
    await database.db.delete(lists);
    await database.db.delete(places);
    await writeFile(path.join(uploadsDir, 'places', 'photo.webp'), 'changed');
    await writeFile(path.join(uploadsDir, 'places', 'new.webp'), 'new');
    expect(await usernames()).toEqual(['anna', 'bruno']);

    const restore = await service.restore({ runId }, { actorId: owner_!.id });
    expect(service.restoreStatus(restore.restoreId)?.status).toBe('running');
    const status = await restore.done;
    expect(status).toEqual({ status: 'success', errorCode: null, committed: true });
    expect(service.inMaintenance()).toBe(false);

    // The app's own pool keeps working on the restored tables.
    expect(await usernames()).toEqual(['anna']);
    const restoredPlaces = await database.db.select({ name: places.name }).from(places);
    expect(restoredPlaces).toEqual([{ name: 'Pizzeria da Gino' }]);
    expect(await listTables()).toEqual(listsBefore);
    expect(
      await database.db
        .select({ rating: placeVisits.rating, spent: placeVisits.spentCents, receipt: placeVisits.receiptKey })
        .from(placeVisits),
    ).toEqual([{ rating: 9, spent: 1850, receipt: 'a'.repeat(32) }]);
    expect(await readFile(path.join(uploadsDir, 'places', 'photo.webp'), 'utf8')).toBe('original');
    expect(existsSync(path.join(uploadsDir, 'places', 'new.webp'))).toBe(false);
    expect(await database.db.select().from(sessions)).toEqual([]);
    expect(await database.db.select().from(overturePlaces)).toEqual([]);
    expect(await database.db.select().from(overtureRegions)).toEqual([
      {
        region: 'IT-34',
        release: null,
        count: 0,
        importedAt: null,
        status: 'pending',
        errorCode: null,
        contactsChecked: false,
      },
    ]);

    // History is the current one (pre_restore included), not the archive's.
    const triggers = (await database.db.select({ t: backupRuns.trigger }).from(backupRuns)).map((r) => r.t).sort();
    expect(triggers).toEqual(['manual', 'pre_restore']);
    const actions = (await database.db.select({ a: auditLog.action }).from(auditLog)).map((r) => r.a);
    expect(actions).toContain('backup.restored');
    // Nothing left behind next to the uploads.
    expect((await readdir(path.dirname(uploadsDir))).sort()).toEqual(['uploads']);
  }, 180_000);

  it('a backup before an update leaves its copies to the next server; a restore test changes nothing', async () => {
    const uploads: string[] = [];
    const own = bare({
      smb: {
        test: async () => {},
        upload: async (_t, file, name) => void uploads.push(`${name}:${existsSync(file)}`),
        download: async () => {},
        remove: async () => {},
      },
    });
    const nas = await own.createDestination({
      kind: 'smb',
      name: 'NAS dopo',
      enabled: true,
      host: 'nas.test',
      share: 'x',
      path: '',
      domain: '',
      username: 'x',
      password: 'segreta',
    });
    const { runId, done } = await own.backup({ trigger: 'pre_update' });
    const outcome = await done;
    expect(outcome).toMatchObject({ status: 'success', copies: [] });
    expect(uploads).toEqual([]);
    const copies = async () => (await own.overview()).runs.find((r) => r.id === runId)!.copies;
    expect(await copies()).toMatchObject([{ destinationName: 'NAS dopo', status: 'waiting', errorCode: null }]);
    expect(await own.resumeCopies()).toEqual({ copied: 1, failed: 0 });
    expect(uploads).toEqual([`${outcome.fileName}:true`]);
    expect(await copies()).toMatchObject([{ status: 'success' }]);
    await own.deleteDestination(nas.id);

    const before = await usernames();
    const test = await own.testRestore(runId, null);
    expect((await own.overview()).restoreTest).toMatchObject({ runId, status: 'running' });
    expect(await test.done).toMatchObject({ runId, status: 'success', errorCode: null });
    expect(await usernames()).toEqual(before);
    // Same length, one byte changed.
    const file = path.join(backupDir, outcome.fileName!);
    const bytes = await readFile(file);
    bytes[bytes.length - 20]! ^= 0xff;
    await writeFile(file, bytes);
    expect(await (await own.testRestore(runId, null)).done).toMatchObject({ status: 'failed', errorCode: 'checksum' });
    expect((await own.overview()).restoreTest).toMatchObject({ status: 'failed', errorCode: 'checksum' });
    expect((await readdir(backupDir)).filter((f) => f.startsWith('.'))).toEqual([]);
    await rm(file);
    await database.db.delete(backupRuns).where(eq(backupRuns.id, runId));
  }, 120_000);

  it('refuses a second backup while one is running', async () => {
    const first = await service.backup({ trigger: 'manual' });
    await expect(service.backup({ trigger: 'manual' })).rejects.toMatchObject({ code: 'busy' });
    await expect(first.done).resolves.toMatchObject({ status: 'success' });
  }, 120_000);

  it('keeps only the newest N backups', async () => {
    await service.saveSettings({ enabled: false, frequency: 'daily', timeLocal: '03:30', weekday: null, keepLast: 2 });
    // Back to back, often within one second: names have one-second resolution, yet each needs its own file.
    const names = new Set<string | null>();
    for (let i = 0; i < 2; i++) {
      const { done } = await service.backup({ trigger: 'manual' });
      names.add((await done).fileName);
    }
    expect(names.size).toBe(2);
    // The safety copy of the first test's restore is kept on top of the limit.
    const files = (await readdir(backupDir)).filter((f) => f.endsWith('.tar.age'));
    expect(files.filter((f) => f.includes('-manual.'))).toHaveLength(2);
    expect(files).toHaveLength(3);
    const ok = await database.db.select().from(backupRuns).where(eq(backupRuns.status, 'success'));
    expect(ok.map((r) => r.trigger).sort()).toEqual(['manual', 'manual', 'pre_restore']);
    const overview = await service.overview();
    expect(overview.runs.filter((r) => r.available)).toHaveLength(3);
    expect(overview.destination.path).toBe(backupDir);
  }, 180_000);

  it('restores the oldest backup and keeps the safety copy on top of the limit', async () => {
    // keepLast is still 2 and there are exactly 2 backups.
    const oldest = await database.db
      .select({ id: backupRuns.id })
      .from(backupRuns)
      .where(and(eq(backupRuns.status, 'success'), eq(backupRuns.trigger, 'manual')))
      .orderBy(asc(backupRuns.startedAt))
      .limit(1);
    const { done } = await service.restore({ runId: oldest[0]!.id }, { actorId: null });
    await expect(done).resolves.toEqual({ status: 'success', errorCode: null, committed: true });
    const files = (await readdir(backupDir)).filter((f) => f.endsWith('.tar.age'));
    expect(files.filter((f) => f.includes('-manual.'))).toHaveLength(2);
    expect(files.filter((f) => f.includes('pre'))).toHaveLength(2); // this one and the first test's
  }, 180_000);

  it('failed restores never push out the real backups, and keep only the last 3 safety copies', async () => {
    const real = async () =>
      (
        await database.db
          .select({ fileName: backupRuns.fileName })
          .from(backupRuns)
          .where(and(eq(backupRuns.status, 'success'), ne(backupRuns.trigger, 'pre_restore')))
          .orderBy(asc(backupRuns.startedAt))
      ).map((r) => r.fileName!);
    const before = await real();
    expect(before).toHaveLength(2);
    const junk = path.join(root, 'junk.tar.age');
    await writeFile(junk, 'not a backup');
    for (let i = 0; i < 4; i++) {
      const { done } = await service.restore({ file: junk }, { actorId: null });
      await expect(done).resolves.toMatchObject({ status: 'failed', committed: false });
    }
    expect(await real()).toEqual(before);
    for (const name of before) expect(existsSync(path.join(backupDir, name))).toBe(true);
    const safety = await database.db.select().from(backupRuns).where(eq(backupRuns.trigger, 'pre_restore'));
    expect(safety).toHaveLength(3);

    // The next backup drops only the oldest real one.
    const { done } = await service.backup({ trigger: 'manual' });
    const next = await done;
    expect(await real()).toEqual([before[1], next.fileName]);
  }, 240_000);

  it.each(['copyToDestinations', 'applyRetention'] as const)(
    'a finished backup survives an error in %s',
    async (step) => {
      const spy = vi.spyOn(service as unknown as Record<typeof step, () => Promise<never>>, step);
      spy.mockRejectedValueOnce(new Error('boom'));
      try {
        const { runId, done } = await service.backup({ trigger: 'manual' });
        const outcome = await done;
        expect(spy).toHaveBeenCalledOnce();
        expect(outcome).toMatchObject({ status: 'success', errorCode: null });
        expect(existsSync(path.join(backupDir, outcome.fileName!))).toBe(true);
        const [run] = await database.db.select().from(backupRuns).where(eq(backupRuns.id, runId));
        expect(run).toMatchObject({ status: 'success', errorCode: null });
        const [entry] = await database.db.select().from(auditLog).where(eq(auditLog.targetId, runId));
        expect(entry).toMatchObject({
          action: 'backup.created',
          result: step === 'copyToDestinations' ? 'error' : 'ok',
        });
      } finally {
        spy.mockRestore();
      }
    },
    120_000,
  );

  it('clears a maintenance flag left by a crashed restore', async () => {
    await database.db
      .update(appSettings)
      .set({ maintenanceSince: new Date(), maintenanceReason: 'restore' })
      .where(eq(appSettings.id, 1));
    const fresh = new BackupService({
      db: database.db,
      logger: silent,
      databaseUrl: url,
      secretKey,
      backupDir,
      uploadsDir,
      dockerContainer: pgToolsDocker,
    });
    await fresh.markInterrupted();
    const [row] = await database.db.select({ since: appSettings.maintenanceSince }).from(appSettings);
    expect(row!.since).toBeNull();
  });

  /** A service of its own, without the Overture one (like the CLI). */
  const bare = (over: Partial<ConstructorParameters<typeof BackupService>[0]> = {}) =>
    new BackupService({
      db: database.db,
      logger: silent,
      databaseUrl: url,
      secretKey,
      backupDir,
      uploadsDir,
      dockerContainer: pgToolsDocker,
      ...over,
    });

  it('writes the default settings when their row is missing', async () => {
    const before = await database.db.select().from(backupSettings);
    await database.db.delete(backupSettings);
    try {
      expect(await bare().loadSettings()).toMatchObject({
        enabled: false,
        frequency: 'daily',
        timeLocal: '03:30',
        weekday: null,
        keepLast: 7,
      });
      expect(await database.db.select().from(backupSettings)).toHaveLength(1);
    } finally {
      await database.db.delete(backupSettings);
      if (before.length) await database.db.insert(backupSettings).values(before);
    }
  });

  it('a run that cannot get a file name ends as failed, not "running" for ever', async () => {
    const own = bare();
    const spy = vi.spyOn(own as unknown as { freeFileName: () => Promise<string> }, 'freeFileName');
    spy.mockRejectedValueOnce(new Error('boom'));
    const { runId, done } = await own.backup({ trigger: 'manual' });
    await expect(done).resolves.toMatchObject({ status: 'failed', errorCode: 'unknown', fileName: null });
    const [run] = await database.db.select().from(backupRuns).where(eq(backupRuns.id, runId));
    expect(run).toMatchObject({ status: 'failed', errorCode: 'unknown' });
    expect((await readdir(backupDir)).filter((f) => f.startsWith('.staging-'))).toEqual([]);
  }, 60_000);

  it('a NAS called like the local folder is not taken for it, nor dropped by a restore', async () => {
    const local = () => database.db.select().from(backupDestinations).where(eq(backupDestinations.kind, 'local'));
    const byName = async () =>
      (await database.db.select().from(backupDestinations))
        .map((d) => [d.name, d.kind])
        .sort(([a], [b]) => (a! < b! ? -1 : 1));
    await database.db.delete(backupDestinations);
    // As saved by an older release, whose local runs then pointed at it.
    const [nas] = await database.db
      .insert(backupDestinations)
      .values({ kind: 'smb', name: 'Locale', smbHost: 'nas.test', smbShare: 'x', smbUsername: 'x', enabled: false })
      .returning();
    const [run] = await database.db
      .insert(backupRuns)
      .values({
        trigger: 'manual',
        destinationId: nas!.id,
        appVersion: '1.0.0',
        schemaVersion: '0000',
        status: 'failed',
      })
      .returning({ id: backupRuns.id });
    const own = bare();
    const id = await own.localDestinationId();
    expect(id).not.toBe(nas!.id);
    expect(await own.localDestinationId()).toBe(id);
    expect(await byName()).toEqual([
      ['Locale', 'smb'],
      ['Locale 2', 'local'],
    ]);
    expect((await local())[0]!.localPath).toBe(backupDir);
    const [kept] = await database.db.select().from(backupDestinations).where(eq(backupDestinations.id, nas!.id));
    expect(kept!.localPath).toBeNull();
    const [moved] = await database.db.select().from(backupRuns).where(eq(backupRuns.id, run!.id));
    expect(moved!.destinationId).toBe(id);

    // A backup that knows the NAS, restored on a server that only has its local folder, under the same name.
    const { done } = await own.backup({ trigger: 'manual' });
    const { runId } = await done;
    await database.db.delete(backupDestinations).where(eq(backupDestinations.id, nas!.id));
    await database.db.update(backupDestinations).set({ name: 'Locale' }).where(eq(backupDestinations.id, id));
    const { done: restored } = await bare().restore({ runId }, { actorId: null });
    await expect(restored).resolves.toMatchObject({ status: 'success', recoveredOff: true });
    expect(await byName()).toEqual([
      ['Locale', 'smb'],
      ['Locale 2', 'local'],
    ]);
  }, 180_000);

  it('the name of the local folder is refused to a NAS, but a NAS that already has it can be edited', async () => {
    const own = bare();
    const [nas] = await database.db.select().from(backupDestinations).where(eq(backupDestinations.kind, 'smb'));
    const form = (name: string) => ({
      kind: 'smb' as const,
      name,
      enabled: false,
      host: 'nas.test',
      share: 'x',
      path: '',
      domain: '',
      username: 'x',
      password: 'segreta',
    });
    await expect(own.updateDestination(nas!.id, form('Locale'))).resolves.toMatchObject({ dto: { name: 'Locale' } });
    await own.updateDestination(nas!.id, form('NAS'));
    await expect(own.updateDestination(nas!.id, form('Locale'))).rejects.toMatchObject({ field: 'name' });
    await database.db.delete(backupDestinations);
    await expect(own.createDestination(form('Locale'))).rejects.toMatchObject({ field: 'name' });
  });

  it('all the attempts of one copy share what they know about their files', async () => {
    const states: unknown[] = [];
    const fail = async (_t: unknown, _f: string, _n: string, _s: string, state?: unknown) => {
      states.push(state);
      throw new BackupError('network');
    };
    const own = bare({
      retryDelayMs: 0,
      smb: { test: async () => {}, upload: fail, download: async () => {}, remove: async () => {} },
    });
    await own.createDestination({
      kind: 'smb',
      name: 'NAS finto',
      enabled: true,
      host: 'nas.test',
      share: 'x',
      path: '',
      domain: '',
      username: 'x',
      password: 'segreta',
    });
    const { done } = await own.backup({ trigger: 'manual' });
    await done;
    expect(states).toHaveLength(3);
    expect(states[0]).toBeTypeOf('object');
    expect(new Set(states).size).toBe(1);
    await database.db.delete(backupDestinations).where(eq(backupDestinations.name, 'NAS finto'));
  }, 60_000);

  it('removes the temporary files of a crash, but not a download in progress', async () => {
    const lib = path.dirname(uploadsDir);
    const kept = await readdir(backupDir);
    await mkdir(path.join(backupDir, '.staging-x'));
    await writeFile(path.join(backupDir, '.staging-x', 'db.dump'), 'plaintext');
    await writeFile(path.join(backupDir, 'spuntino-20260101-000000-manual.tar.age.part'), 'half');
    await writeFile(path.join(backupDir, '.fetch-new.tar.age'), 'downloading');
    await writeFile(path.join(backupDir, '.fetch-old.tar.age'), 'abandoned');
    const old = new Date(Date.now() - 25 * 3_600_000);
    await utimes(path.join(backupDir, '.fetch-old.tar.age'), old, old);
    await writeFile(path.join(backupDir, 'notes.txt'), 'of the admin');
    await mkdir(path.join(lib, '.spuntino-restore-x', 'uploads'), { recursive: true });
    await writeFile(path.join(lib, '.spuntino-restore-x', 'restore.sql'), 'plaintext');

    await bare().markInterrupted();
    expect((await readdir(backupDir)).sort()).toEqual([...kept, '.fetch-new.tar.age', 'notes.txt'].sort());
    expect(await readdir(lib)).toEqual(['uploads']);
    expect(await readFile(path.join(uploadsDir, 'places', 'photo.webp'), 'utf8')).toBe('original');
    await rm(path.join(backupDir, '.fetch-new.tar.age'));
    await rm(path.join(backupDir, 'notes.txt'));
  });

  it('completes a photo swap cut in half, and never deletes photos it cannot place', async () => {
    const lib = path.dirname(uploadsDir);
    const half = async (id: string) => {
      await mkdir(path.join(lib, `uploads.pre-restore-${id}`), { recursive: true });
      await writeFile(path.join(lib, `uploads.pre-restore-${id}`, 'a.webp'), 'before');
      await mkdir(path.join(lib, `.spuntino-restore-${id}`, 'uploads'), { recursive: true });
      await writeFile(path.join(lib, `.spuntino-restore-${id}`, 'uploads', 'a.webp'), 'restored');
      await writeFile(path.join(lib, `.spuntino-restore-${id}`, 'db.dump'), 'plaintext');
    };
    const aside = path.join(root, 'aside');
    await rename(uploadsDir, aside);
    await half('1');
    await bare().markInterrupted();
    expect(await readFile(path.join(uploadsDir, 'a.webp'), 'utf8')).toBe('restored');
    expect(await readdir(lib)).toEqual(['uploads']);

    // A crash after the swap: only the old photos are left to remove.
    const previous = path.join(lib, 'uploads.pre-restore-3');
    await mkdir(previous);
    await writeFile(path.join(previous, 'a.webp'), 'before');
    await bare().markInterrupted();
    expect(await readFile(path.join(uploadsDir, 'a.webp'), 'utf8')).toBe('restored');
    expect(await readdir(lib)).toEqual(['uploads']);

    // No photo folder and nothing restored to put there: the previous one comes back.
    await rename(uploadsDir, previous);
    await bare().markInterrupted();
    expect(await readFile(path.join(uploadsDir, 'a.webp'), 'utf8')).toBe('restored');
    expect(await readdir(lib)).toEqual(['uploads']);

    // Photos saved after the crash: both folders stay, only the database in clear goes.
    await half('2');
    await bare().markInterrupted();
    expect(await readFile(path.join(uploadsDir, 'a.webp'), 'utf8')).toBe('restored');
    expect((await readdir(lib)).sort()).toEqual(['.spuntino-restore-2', 'uploads', 'uploads.pre-restore-2']);
    expect(await readdir(path.join(lib, '.spuntino-restore-2'))).toEqual(['uploads']);

    await rm(lib, { recursive: true });
    await mkdir(lib);
    await rename(aside, uploadsDir);
  });

  it('a failed migration after the restore still leaves photos, history and venues in line', async () => {
    const { done } = await bare().backup({ trigger: 'manual' });
    const { runId } = await done;
    await writeFile(path.join(uploadsDir, 'places', 'photo.webp'), 'changed');
    const newer = path.join(root, 'newer-release');
    await mkdir(path.join(newer, 'meta'), { recursive: true });
    await writeFile(
      path.join(newer, 'meta', '_journal.json'),
      JSON.stringify({ entries: [{ idx: 0, tag: '9999_future' }] }),
    );
    const migrate = vi.fn(async () => {
      throw new Error('boom');
    });
    const { done: restored } = await bare({ migrationsDir: newer, migrate }).restore({ runId }, { actorId: null });
    await expect(restored).resolves.toMatchObject({ status: 'failed', committed: true });
    expect(migrate).toHaveBeenCalledOnce();
    expect(await readFile(path.join(uploadsDir, 'places', 'photo.webp'), 'utf8')).toBe('original');
    expect(await readdir(path.dirname(uploadsDir))).toEqual(['uploads']);
    // The safety copy made by this very restore is in the history.
    const [latest] = await database.db.select().from(backupRuns).orderBy(desc(backupRuns.startedAt)).limit(1);
    expect(latest).toMatchObject({ trigger: 'pre_restore', status: 'success' });
  }, 180_000);

  it('a restore without the Overture service (CLI) marks the regions to import again', async () => {
    await database.db
      .update(overtureRegions)
      .set({ release: '2026-12-16.0', count: 1, status: 'ok', importedAt: new Date(), contactsChecked: true });
    const { done } = await bare().backup({ trigger: 'manual' });
    const { runId } = await done;
    const { done: restored } = await bare().restore({ runId }, { actorId: null });
    await expect(restored).resolves.toMatchObject({ status: 'success' });
    expect(await database.db.select().from(overtureRegions)).toEqual([
      {
        region: 'IT-34',
        release: null,
        count: 0,
        importedAt: null,
        status: 'pending',
        errorCode: null,
        contactsChecked: false,
      },
    ]);
  }, 180_000);

  it('the restore cleanup knows every kind of object the migrations create', async () => {
    // CLEAN_SQL drops tables, sequences and enums. A function, view or domain added by a future migration
    // would make every restore fail (safely): extend CLEAN_SQL first, then this list.
    const notExtension = (oid: string) =>
      `NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = ${oid} AND d.deptype = 'e')`;
    const others = await database.db.execute<{ kind: string; name: string }>(
      sql.raw(`
        SELECT 'relation ' || c.relkind::text AS kind, c.relname AS name FROM pg_class c
          JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'public' AND c.relkind NOT IN ('r', 'p', 'S', 'i', 'I') AND ${notExtension('c.oid')}
        UNION ALL
        SELECT 'function', p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
          WHERE n.nspname = 'public' AND ${notExtension('p.oid')}
        UNION ALL
        SELECT 'type ' || t.typtype::text, t.typname FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
          WHERE n.nspname = 'public' AND t.typtype NOT IN ('e', 'c') AND t.typcategory <> 'A' AND ${notExtension('t.oid')}
      `),
    );
    expect([...others]).toEqual([]);
  });

  it('a destination deleted while the backup runs fails its copy, not the backup', async () => {
    const [gone] = await database.db
      .insert(backupDestinations)
      .values({ kind: 'smb', name: 'NAS tolto', smbHost: 'nas.test', smbShare: 'x', smbUsername: 'x' })
      .returning();
    const spy = vi.spyOn(service as unknown as { remoteDestinations: () => Promise<unknown[]> }, 'remoteDestinations');
    spy.mockImplementationOnce(async () => {
      await database.db.delete(backupDestinations).where(eq(backupDestinations.id, gone!.id));
      return [gone];
    });
    try {
      const { runId, done } = await service.backup({ trigger: 'manual' });
      const outcome = await done;
      expect(outcome).toMatchObject({ status: 'success', copies: [{ destinationId: gone!.id, status: 'failed' }] });
      expect(existsSync(path.join(backupDir, outcome.fileName!))).toBe(true);
      const [entry] = await database.db.select().from(auditLog).where(eq(auditLog.targetId, runId));
      expect(entry).toMatchObject({ action: 'backup.created', result: 'error' });
    } finally {
      spy.mockRestore();
    }
  }, 120_000);

  it('a finished backup survives an activity log that cannot be written', async () => {
    const spy = vi.spyOn(service as unknown as { applyRetention: () => Promise<number> }, 'applyRetention');
    // The last step before the log entry.
    spy.mockImplementationOnce(async () => {
      await database.db.execute(sql`ALTER TABLE audit_log RENAME TO audit_log_away`);
      return 0;
    });
    try {
      const { runId, done } = await service.backup({ trigger: 'manual' });
      const outcome = await done;
      expect(outcome).toMatchObject({ status: 'success', errorCode: null });
      expect(existsSync(path.join(backupDir, outcome.fileName!))).toBe(true);
      const [run] = await database.db.select().from(backupRuns).where(eq(backupRuns.id, runId));
      expect(run).toMatchObject({ status: 'success' });
    } finally {
      spy.mockRestore();
      await database.db.execute(sql`ALTER TABLE IF EXISTS audit_log_away RENAME TO audit_log`);
    }
  }, 120_000);

  it('refuses a backup made by a newer release and changes nothing', async () => {
    const { done } = await service.backup({ trigger: 'manual' });
    const { runId } = await done;
    // Pretend this release only knows migrations up to 0001.
    const fakeMigrations = path.join(root, 'old-release');
    await mkdir(path.join(fakeMigrations, 'meta'), { recursive: true });
    await writeFile(
      path.join(fakeMigrations, 'meta', '_journal.json'),
      JSON.stringify({
        entries: [
          { idx: 0, tag: '0000_extensions' },
          { idx: 1, tag: '0001_schema' },
        ],
      }),
    );
    const older = new BackupService({
      db: database.db,
      logger: silent,
      databaseUrl: url,
      secretKey,
      backupDir,
      uploadsDir,
      dockerContainer: pgToolsDocker,
      migrationsDir: fakeMigrations,
    });
    const before = await usernames();
    const { done: restored } = await older.restore({ runId }, { actorId: null });
    await expect(restored).resolves.toEqual({ status: 'failed', errorCode: 'schema_newer', committed: false });
    expect(await usernames()).toEqual(before);
    expect(older.inMaintenance()).toBe(false);
  }, 180_000);

  it('cannot open a backup with another APP_SECRET_KEY', async () => {
    const { done } = await service.backup({ trigger: 'manual' });
    const { runId } = await done;
    const stranger = new BackupService({
      db: database.db,
      logger: silent,
      databaseUrl: url,
      secretKey: randomBytes(32),
      backupDir,
      uploadsDir,
      dockerContainer: pgToolsDocker,
    });
    const { done: restored } = await stranger.restore({ runId }, { actorId: null });
    await expect(restored).resolves.toEqual({ status: 'failed', errorCode: 'encrypt', committed: false });
  }, 180_000);

  it('the scheduler check runs a backup once per slot, and never when disabled', async () => {
    let clock = new Date('2026-06-01T12:00:00Z');
    const scheduled = new BackupService({
      db: database.db,
      logger: silent,
      databaseUrl: url,
      secretKey,
      backupDir,
      uploadsDir,
      dockerContainer: pgToolsDocker,
      now: () => clock,
    });
    await scheduled.saveSettings({
      enabled: false,
      frequency: 'daily',
      timeLocal: '03:30',
      weekday: null,
      keepLast: 5,
    });
    clock = new Date('2026-06-03T12:00:00Z');
    expect(await scheduled.tick()).toBeNull();

    clock = new Date('2026-06-01T12:00:00Z');
    await scheduled.saveSettings({ enabled: true, frequency: 'daily', timeLocal: '03:30', weekday: null, keepLast: 5 });
    // Saved at noon: today's 03:30 slot came before the change, so nothing is owed yet.
    expect(await scheduled.tick()).toBeNull();

    clock = new Date('2026-06-02T12:00:00Z');
    const runId = await scheduled.tick();
    expect(runId).toEqual(expect.any(String));
    const [run] = await database.db.select().from(backupRuns).where(eq(backupRuns.id, runId!));
    expect(run).toMatchObject({ trigger: 'scheduled', status: 'success' });
    // Same slot again: already done.
    expect(await scheduled.tick()).toBeNull();
  }, 180_000);

  it('a backup that cannot be written is marked failed, audited, and leaves no file behind', async () => {
    const blocker = path.join(root, 'not-a-folder');
    await writeFile(blocker, 'x');
    const broken = new BackupService({
      db: database.db,
      logger: silent,
      databaseUrl: url,
      secretKey,
      backupDir: blocker,
      uploadsDir,
      dockerContainer: pgToolsDocker,
    });
    const { runId, done } = await broken.backup({ trigger: 'manual' });
    const outcome = await done;
    expect(outcome).toMatchObject({ runId, status: 'failed', fileName: null, copies: [] });
    expect(outcome.errorCode).toEqual(expect.any(String));
    const [run] = await database.db.select().from(backupRuns).where(eq(backupRuns.id, runId));
    expect(run).toMatchObject({ status: 'failed', errorCode: outcome.errorCode });
    expect(run!.finishedAt).not.toBeNull();
    const audited = await database.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, 'backup.failed'), eq(auditLog.targetId, runId)));
    expect(audited).toHaveLength(1);
    expect(await readFile(blocker, 'utf8')).toBe('x');
    // The next backup with the real folder works again (and puts the local destination back).
    const { done: again } = await service.backup({ trigger: 'manual' });
    await expect(again).resolves.toMatchObject({ status: 'success' });
  }, 180_000);

  const token = (userId: string, hash: string) => ({
    userId,
    kind: 'reset_password' as const,
    tokenHash: hash.repeat(64),
    email: 'anna@example.com',
    expiresAt: new Date(Date.now() + 3_600_000),
  });

  it('a restore keeps the newer audit entries and revokes the email links', async () => {
    const [anna] = await database.db.select().from(users).where(eq(users.username, 'anna'));
    await database.db.insert(emailTokens).values(token(anna!.id, 'a'));
    await database.db.insert(updateSettings).values({ id: 1 }).onConflictDoNothing();
    await database.db.update(updateSettings).set({ lastReportedAt: new Date('2026-01-01T00:00:00Z') });
    const { done } = await bare().backup({ trigger: 'manual' });
    const { runId } = await done;

    // After the backup: a user the backup does not know, what they did, and an update already written down.
    const later = await createAdmin(database.db, 'dopo');
    const [ghost] = await database.db.select().from(users).where(eq(users.username, later.username));
    await database.db.insert(emailTokens).values(token(ghost!.id, 'b'));
    // More than one INSERT when they are written back.
    await database.db
      .insert(auditLog)
      .values(Array.from({ length: 1200 }, () => ({ actorId: ghost!.id, action: 'auth.login', at: new Date() })));
    const reportedAt = new Date('2026-02-01T00:00:00Z');
    await database.db.update(updateSettings).set({ lastReportedAt: reportedAt });

    const { done: restored } = await bare().restore({ runId }, { actorId: null });
    await expect(restored).resolves.toMatchObject({ status: 'success' });
    expect(await usernames()).not.toContain('dopo');
    expect(await database.db.select().from(auditLog).where(eq(auditLog.actorId, ghost!.id))).toHaveLength(1200);
    expect(await database.db.select().from(emailTokens)).toEqual([]);
    const [settings] = await database.db.select().from(updateSettings);
    expect(settings!.lastReportedAt).toEqual(reportedAt);
  }, 180_000);

  it('a damaged local file: a good remote copy is used, else the checksum error', async () => {
    const remote = new Map<string, Buffer>();
    let fail = false;
    const smb = {
      test: async () => {},
      upload: async (_t: unknown, file: string, name: string) => void remote.set(name, await readFile(file)),
      download: async (_t: unknown, name: string, out: NodeJS.WritableStream) => {
        if (fail) {
          // Closed first, as the real client does: an open stream would create the file after its removal.
          await new Promise<void>((resolve) => out.end(() => resolve()));
          throw new Error('unreachable');
        }
        await new Promise<void>((resolve) => out.end(remote.get(name)!, () => resolve()));
      },
      remove: async () => {},
    };
    const withNas = bare({ smb, retryDelayMs: 0 });
    const nas = await withNas.createDestination({
      kind: 'smb',
      name: 'NAS finto',
      enabled: true,
      host: 'nas',
      share: 'backups',
      path: '',
      domain: '',
      username: 'u',
      password: 'p',
    });
    const { done } = await withNas.backup({ trigger: 'manual' });
    const { runId, fileName } = await done;
    const local = path.join(backupDir, fileName!);
    const good = await readFile(local);
    await writeFile(local, 'damaged');

    const fetched = await withNas.runFile(runId);
    expect(fetched.file).not.toBe(local);
    expect(await readFile(fetched.file)).toEqual(good);
    await fetched.cleanup();
    const { done: restored } = await withNas.restore({ runId }, { actorId: null });
    await expect(restored).resolves.toMatchObject({ status: 'success' });

    fail = true;
    await expect(withNas.runFile(runId)).rejects.toMatchObject({ code: 'checksum' });
    fail = false;
    remote.set(fileName!, Buffer.from('damaged too'));
    await expect(withNas.runFile(runId)).rejects.toMatchObject({ code: 'checksum' });
    await withNas.deleteDestination(nas.id);
    await expect(withNas.runFile(runId)).rejects.toMatchObject({ code: 'checksum' });
    expect(await readFile(local, 'utf8')).toBe('damaged');
    expect((await readdir(backupDir)).filter((f) => f.startsWith('.fetch-'))).toEqual([]);
    await rm(local);
  }, 180_000);

  it('is in maintenance already while the safety copy is made, and leaves it when the copy fails', async () => {
    const { done } = await bare().backup({ trigger: 'manual' });
    const { runId } = await done;
    const flag = async () =>
      (await database.db.select({ since: appSettings.maintenanceSince }).from(appSettings))[0]!.since;
    const subject = bare({ maintenanceSettleMs: 1 });
    const internals = subject as unknown as { performBackup: (...args: unknown[]) => Promise<unknown> };
    const original = internals.performBackup.bind(subject);
    const seen: unknown[] = [];
    const spy = vi.spyOn(internals, 'performBackup').mockImplementation(async (...args) => {
      seen.push(subject.inMaintenance(), await flag());
      return original(...args);
    });
    await expect((await subject.restore({ runId }, { actorId: null })).done).resolves.toMatchObject({
      status: 'success',
    });
    expect(seen).toEqual([true, expect.any(Date)]);
    spy.mockRestore();

    // The safety copy holds the flag: restoring it does not leave the app in maintenance.
    const [safety] = await database.db
      .select({ id: backupRuns.id })
      .from(backupRuns)
      .where(eq(backupRuns.trigger, 'pre_restore'))
      .orderBy(desc(backupRuns.startedAt))
      .limit(1);
    await expect((await bare().restore({ runId: safety!.id }, { actorId: null })).done).resolves.toMatchObject({
      status: 'success',
    });
    expect(await flag()).toBeNull();

    const archiving = vi.spyOn(archive, 'createArchive').mockRejectedValueOnce(new BackupError('disk_full', 'finto'));
    const failing = bare();
    const before = await usernames();
    await expect((await failing.restore({ runId }, { actorId: null })).done).resolves.toEqual({
      status: 'failed',
      errorCode: 'disk_full',
      committed: false,
    });
    archiving.mockRestore();
    expect(failing.inMaintenance()).toBe(false);
    expect(await flag()).toBeNull();
    expect(await usernames()).toEqual(before);
  }, 180_000);

  it('tries once more, dump included, when the photos change while they are archived', async () => {
    const original = archive.createArchive;
    const dumps: string[] = [];
    const spy = vi.spyOn(archive, 'createArchive');
    spy.mockImplementationOnce(async (opts) => {
      dumps.push(await archive.sha256File(path.join(opts.stagingDir, archive.DUMP)));
      await writeFile(opts.outFile, 'half');
      // A change of the database between the two attempts: the second dump must have it.
      await createAdmin(database.db, 'frattanto');
      throw new archive.FilesChangedError('finto');
    });
    spy.mockImplementationOnce(async (opts) => {
      expect(existsSync(opts.outFile)).toBe(false);
      dumps.push(await archive.sha256File(path.join(opts.stagingDir, archive.DUMP)));
      await original(opts);
    });
    try {
      const { done } = await bare().backup({ trigger: 'manual' });
      await expect(done).resolves.toMatchObject({ status: 'success' });
      expect(spy).toHaveBeenCalledTimes(2);
      expect(dumps[1]).not.toBe(dumps[0]);

      // Twice in a row, or any other failure: reported as before.
      for (const [error, calls] of [
        [new archive.FilesChangedError('finto'), 2],
        [new BackupError('archive', 'finto'), 1],
        [new BackupError('encrypt', 'finto'), 1],
      ] as const) {
        spy.mockReset();
        spy.mockRejectedValue(error);
        const { done: failed } = await bare().backup({ trigger: 'manual' });
        await expect(failed).resolves.toMatchObject({ status: 'failed', errorCode: error.code });
        expect(spy).toHaveBeenCalledTimes(calls);
      }
    } finally {
      spy.mockRestore();
    }
  }, 180_000);

  describe('NAS, cloud and schedule of the backup', () => {
    const OLD = { enabled: true, frequency: 'weekly' as const, timeLocal: '02:15', weekday: 3, keepLast: 1 };
    const DEFAULTS = { enabled: false, frequency: 'daily' as const, timeLocal: '03:30', weekday: null, keepLast: 7 };
    const nas = (name: string) => ({
      kind: 'smb' as const,
      name,
      enabled: true,
      host: 'nas',
      share: 'backups',
      path: '',
      domain: '',
      username: 'u',
      password: 'segreta',
    });
    const remotes = async () => (await database.db.select().from(backupDestinations)).filter((d) => d.kind !== 'local');
    const clearRemotes = () => database.db.delete(backupDestinations).where(ne(backupDestinations.kind, 'local'));
    const offline = {
      test: async () => {},
      upload: async () => {},
      download: async () => {},
      remove: async () => {},
    };

    /** A backup of a configured server, as the file a new server would be given. */
    const oldServer = async () => {
      await clearRemotes();
      const old = bare({ smb: offline });
      await old.createDestination(nas('NAS vecchio'));
      await database.db
        .update(backupDestinations)
        .set({ lastTestAt: new Date(), lastTestOk: true })
        .where(eq(backupDestinations.name, 'NAS vecchio'));
      await old.saveSettings(OLD);
      const { done } = await old.backup({ trigger: 'manual' });
      const file = path.join(root, `old-${randomBytes(4).toString('hex')}.tar.age`);
      await copyFile(path.join(backupDir, (await done).fileName!), file);
      await clearRemotes();
      return file;
    };
    const restore = async (file: string) => (await bare({ smb: offline }).restore({ file }, { actorId: null })).done;

    it('a new server recovers them switched off, and keeps its local backups', async () => {
      const file = await oldServer();
      await bare().saveSettings(DEFAULTS);
      for (let i = 0; i < 2; i++) await (await bare().backup({ trigger: 'manual' })).done;
      const local = async () => (await readdir(backupDir)).filter((f) => f.endsWith('-manual.tar.age'));
      const files = await local();
      const [own] = await database.db.select().from(backupDestinations);
      const runs = (await database.db.select().from(backupRuns)).length;

      await expect(restore(file)).resolves.toEqual({
        status: 'success',
        errorCode: null,
        committed: true,
        recoveredOff: true,
      });
      const [recovered] = await remotes();
      expect(recovered).toMatchObject({ name: 'NAS vecchio', enabled: false, lastTestAt: null, lastTestOk: null });
      expect(decrypt(secretKey, recovered!.smbPasswordEnc!)).toBe('segreta');
      expect(await bare().loadSettings()).toMatchObject({ ...OLD, enabled: false });
      const locals = (await database.db.select().from(backupDestinations)).filter((d) => d.kind === 'local');
      expect(locals).toEqual([own]);
      // This server's history plus the safety copy; the old keepLast of 1 has not pruned anything.
      expect(await database.db.select().from(backupRuns)).toHaveLength(runs + 1);
      expect(await local()).toEqual(files);
    }, 180_000);

    it('still prunes old safety copies when the backup is no stricter than the server', async () => {
      await clearRemotes();
      await bare().saveSettings(DEFAULTS);
      const { done } = await bare().backup({ trigger: 'manual' });
      const { runId } = await done;
      for (let i = 0; i < 5; i++) await (await bare().restore({ runId }, { actorId: null })).done;
      const safety = await database.db
        .select()
        .from(backupRuns)
        .where(and(eq(backupRuns.trigger, 'pre_restore'), eq(backupRuns.status, 'success')));
      expect(safety).toHaveLength(3);
    }, 180_000);

    it('a server with destinations of its own keeps only what it has', async () => {
      const file = await oldServer();
      await bare().saveSettings(DEFAULTS);
      await bare({ smb: offline }).createDestination(nas('NAS nuovo'));
      await expect(restore(file)).resolves.not.toHaveProperty('recoveredOff');
      expect(await remotes()).toMatchObject([{ name: 'NAS nuovo', enabled: true }]);
      expect(await bare().loadSettings()).toMatchObject(DEFAULTS);
    }, 180_000);

    it('a schedule the server has set for itself is not overwritten', async () => {
      const file = await oldServer();
      const mine = { ...DEFAULTS, enabled: true, keepLast: 20 };
      await bare().saveSettings(mine);
      await expect(restore(file)).resolves.toMatchObject({ status: 'success', recoveredOff: true });
      expect(await remotes()).toMatchObject([{ name: 'NAS vecchio', enabled: false }]);
      expect(await bare().loadSettings()).toMatchObject(mine);
    }, 180_000);

    it('stay off even when the history cannot be written back', async () => {
      const file = await oldServer();
      await bare().saveSettings(DEFAULTS);
      const real = database.db.transaction.bind(database.db);
      let calls = 0;
      // The first transaction is the lock, the second puts the history back.
      const spy = vi
        .spyOn(database.db, 'transaction')
        .mockImplementation(((fn: Parameters<typeof real>[0]) =>
          ++calls === 2 ? Promise.reject(new Error('boom')) : real(fn)) as typeof real);
      try {
        await expect(restore(file)).resolves.toMatchObject({ status: 'success' });
      } finally {
        spy.mockRestore();
      }
      expect(await remotes()).toMatchObject([{ name: 'NAS vecchio', enabled: false }]);
      expect((await database.db.select().from(backupSettings))[0]).toMatchObject({ enabled: false });
      await clearRemotes();
    }, 180_000);
  });

  it('restores a backup made before migration 0014 dropped the unused columns', async () => {
    const { db } = database;
    await db.execute(sql`ALTER TABLE app_settings ADD COLUMN update_check_enabled boolean DEFAULT true NOT NULL,
      ADD COLUMN last_update_check_at timestamptz, ADD COLUMN latest_release varchar(20)`);
    await db.execute(sql`ALTER TABLE backup_settings ADD COLUMN destination_ids uuid[] DEFAULT '{}'::uuid[] NOT NULL`);
    await db.execute(sql`UPDATE app_settings SET latest_release = '1.5.3'`);
    // What 0015 to 0019 added goes too: that release did not have it.
    await db.execute(sql`DROP TABLE list_place_links, list_places, list_invites, list_members, lists`);
    await db.execute(sql`ALTER TABLE user_preferences DROP COLUMN app`);
    await db.execute(sql`ALTER TABLE places DROP COLUMN tags, DROP COLUMN phone, DROP COLUMN website`);
    await db.execute(sql`ALTER TABLE overture_places DROP COLUMN phone, DROP COLUMN website`);
    await db.execute(sql`ALTER TABLE overture_regions DROP COLUMN contacts_checked`);
    await db.execute(sql`ALTER TABLE users DROP COLUMN temporary_password_expires_at, DROP COLUMN storage_limit_mb`);
    // 1.5.3: the same migrations without 0014 and the later ones.
    const older = path.join(root, 'older-release');
    await mkdir(path.join(older, 'meta'), { recursive: true });
    const journal = JSON.parse(await readFile(path.join(findMigrationsDir(), 'meta', '_journal.json'), 'utf8')) as {
      entries: { tag: string; when: number }[];
    };
    const later = journal.entries.filter((e) => e.tag >= '0014').map((e) => e.when);
    await db.execute(sql`DELETE FROM drizzle.__drizzle_migrations WHERE created_at >= ${Math.min(...later)}`);
    journal.entries = journal.entries.filter((e) => e.tag < '0014');
    await writeFile(path.join(older, 'meta', '_journal.json'), JSON.stringify(journal));
    const { done } = await bare({ migrationsDir: older }).backup({ trigger: 'manual' });
    const { runId } = await done;
    // The server is updated, then goes back to that backup.
    await runMigrations(url);
    const { done: restored } = await bare().restore({ runId }, { actorId: null });
    await expect(restored).resolves.toMatchObject({ status: 'success' });
    const left = await db.execute(sql`SELECT column_name FROM information_schema.columns
      WHERE column_name IN ('update_check_enabled', 'last_update_check_at', 'latest_release', 'destination_ids')`);
    expect([...left]).toEqual([]);
    expect(await db.select().from(backupSettings)).toHaveLength(1);
  }, 180_000);

  // Last: it removes the table from this throwaway database.
  it('restores a backup older than the email links table', async () => {
    await database.db.execute(sql`DROP TABLE email_tokens`);
    const { done } = await bare().backup({ trigger: 'manual' });
    const { runId } = await done;
    const { done: restored } = await bare().restore({ runId }, { actorId: null });
    await expect(restored).resolves.toMatchObject({ status: 'success' });
  }, 180_000);
});
