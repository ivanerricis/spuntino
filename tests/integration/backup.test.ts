import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { and, asc, eq, sql } from 'drizzle-orm';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAdmin } from '../../src/server/auth/users';
import { BackupService } from '../../src/server/backup/service';
import { createDatabase } from '../../src/server/db/client';
import { runMigrations } from '../../src/server/db/migrate';
import {
  appSettings,
  auditLog,
  backupRuns,
  categories,
  overturePlaces,
  overtureRegions,
  placeVisits,
  places,
  sessions,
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
      { region: 'IT-34', release: null, count: 0, importedAt: null, status: 'pending', errorCode: null },
    ]);

    // History is the current one (pre_restore included), not the archive's.
    const triggers = (await database.db.select({ t: backupRuns.trigger }).from(backupRuns)).map((r) => r.t).sort();
    expect(triggers).toEqual(['manual', 'pre_restore']);
    const actions = (await database.db.select({ a: auditLog.action }).from(auditLog)).map((r) => r.a);
    expect(actions).toContain('backup.restored');
    // Nothing left behind next to the uploads.
    expect((await readdir(path.dirname(uploadsDir))).sort()).toEqual(['uploads']);
  }, 180_000);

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
    const files = (await readdir(backupDir)).filter((f) => f.endsWith('.tar.age'));
    expect(files).toHaveLength(2);
    const ok = await database.db.select().from(backupRuns).where(eq(backupRuns.status, 'success'));
    expect(ok).toHaveLength(2);
    const overview = await service.overview();
    expect(overview.runs.filter((r) => r.available)).toHaveLength(2);
    expect(overview.destination.path).toBe(backupDir);
  }, 180_000);

  it('restores the oldest backup even when the safety copy pushes it past the limit', async () => {
    // keepLast is still 2 and there are exactly 2 backups: the pre_restore copy makes 3.
    const oldest = await database.db
      .select({ id: backupRuns.id })
      .from(backupRuns)
      .where(and(eq(backupRuns.status, 'success'), eq(backupRuns.trigger, 'manual')))
      .orderBy(asc(backupRuns.startedAt))
      .limit(1);
    const { done } = await service.restore({ runId: oldest[0]!.id }, { actorId: null });
    await expect(done).resolves.toEqual({ status: 'success', errorCode: null, committed: true });
    // Pruning ran afterwards: the limit holds again.
    expect((await readdir(backupDir)).filter((f) => f.endsWith('.tar.age'))).toHaveLength(2);
  }, 180_000);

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
});
