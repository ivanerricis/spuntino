import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import postgres from 'postgres';
import type { BackupOverview, RestoreStatus } from '@shared/backup';
import { RESTORE_CONFIRM_WORD } from '@shared/backup';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import * as archive from '../../src/server/backup/archive';
import { BackupError } from '../../src/server/backup/tools';
import { createDatabase } from '../../src/server/db/client';
import { runMigrations } from '../../src/server/db/migrate';
import { appSettings, auditLog, backupRuns } from '../../src/server/db/schema';
import { elevate, loginAdmin } from './helpers/api';
import { makeTestApp, type TestApp } from './helpers/auth';
import { backupToolsAvailable, pgToolsDocker } from './helpers/backup-tools';
import { testDatabaseUrl } from './helpers/db';

const enabled = Boolean(testDatabaseUrl) && backupToolsAvailable();

/**
 * What the admin gets when a restore fails, over HTTP. On a database of its own: the maintenance flag is one
 * global row, and on a shared database it would answer 503 to the other suites.
 */
describe.skipIf(!enabled)('a restore that fails, seen from the API', { timeout: 120_000 }, () => {
  const dbName = `spuntino_restore_api_${randomBytes(4).toString('hex')}_test`;
  let database: ReturnType<typeof createDatabase>;
  let t: TestApp;
  let root: string;

  beforeAll(async () => {
    const admin = postgres(testDatabaseUrl!, { max: 1, onnotice: () => {} });
    await admin.unsafe(`CREATE DATABASE "${dbName}"`);
    await admin.end();
    const u = new URL(testDatabaseUrl!);
    u.pathname = `/${dbName}`;
    await runMigrations(u.toString());
    database = createDatabase(u.toString(), { max: 4 });
    root = await mkdtemp(path.join(tmpdir(), 'spuntino-restore-api-'));
    t = makeTestApp(database.db, {
      env: {
        DATABASE_URL: u.toString(),
        BACKUP_DIR: path.join(root, 'backups'),
        UPLOADS_DIR: path.join(root, 'uploads'),
        ...(pgToolsDocker ? { PG_TOOLS_DOCKER: pgToolsDocker } : {}),
      },
    });
  }, 60_000);

  afterAll(async () => {
    await database?.close();
    const admin = postgres(testDatabaseUrl!, { max: 1, onnotice: () => {} });
    await admin.unsafe(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
    await admin.end();
    if (root) await rm(root, { recursive: true, force: true });
  }, 60_000);

  afterEach(() => vi.restoreAllMocks());

  const flag = async () =>
    (await database.db.select({ since: appSettings.maintenanceSince }).from(appSettings))[0]!.since;

  async function adminWithBackup() {
    const admin = await loginAdmin(t);
    await elevate(admin.agent, admin.password, admin.secret);
    const { runId } = (await admin.agent.post<{ runId: string }>('/api/admin/backups/run')).body;
    const run = await vi.waitFor(
      async () => {
        const found = (await admin.agent.get<BackupOverview>('/api/admin/backups')).body.runs.find(
          (r) => r.id === runId,
        );
        expect(found?.status).toBe('success');
        return found!;
      },
      { timeout: 30_000, interval: 200 },
    );
    return { admin, run };
  }

  const startRestore = async (agent: Awaited<ReturnType<typeof loginAdmin>>['agent'], runId: string) => {
    // The history says "success" a moment before the backup lets go of the lock: until then the answer is 409.
    const res = await vi.waitFor(
      async () => {
        const got = await agent.post<{ restoreId: string }>(`/api/admin/backups/${runId}/restore`, {
          confirm: RESTORE_CONFIRM_WORD,
        });
        expect(got.status).not.toBe(409);
        return got;
      },
      { timeout: 30_000, interval: 200 },
    );
    expect(res.status).toBe(202);
    return res.body.restoreId;
  };
  /** The page that waits for a restore has no session: the status route is public. */
  const status = async (id: string) => (await t.agent().get<RestoreStatus>(`/api/maintenance/restore/${id}`)).body;
  const ended = (id: string) =>
    vi.waitFor(
      async () => {
        const now = await status(id);
        expect(now.status).not.toBe('running');
        return now;
      },
      { timeout: 30_000, interval: 200 },
    );

  it('answers 503 while it runs, then says it failed and leaves the app as it was', async () => {
    const { admin, run } = await adminWithBackup();
    let fail = () => {};
    // The safety copy waits here until the test has looked at the app in maintenance.
    const copy = vi.spyOn(archive, 'createArchive').mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          fail = () => reject(new BackupError('disk_full', 'finto'));
        }),
    );
    const id = await startRestore(admin.agent, run.id);
    await vi.waitFor(() => expect(copy).toHaveBeenCalled(), { timeout: 30_000 });

    const busy = await admin.agent.get('/api/auth/me');
    expect([busy.status, busy.body.error?.code, busy.headers.get('retry-after')]).toEqual([503, 'maintenance', '30']);
    expect((await status(id)).status).toBe('running');

    fail();
    expect(await ended(id)).toEqual({ status: 'failed', errorCode: 'disk_full', committed: false });
    expect(await flag()).toBeNull();
    // Out of maintenance (once the short cache of the flag has expired), and still signed in.
    await vi.waitFor(async () => expect((await admin.agent.get('/api/auth/me')).status).toBe(200), {
      timeout: 10_000,
      interval: 500,
    });
  });

  it('a backup that cannot be opened: error code for the admin, data and session untouched', async () => {
    const { admin, run } = await adminWithBackup();
    // Not an archive, but with the checksum the history expects: it fails only once the restore is under way.
    const file = path.join(root, 'backups', run.fileName!);
    await writeFile(file, 'non un backup');
    await database.db
      .update(backupRuns)
      .set({
        sha256: createHash('sha256')
          .update(await readFile(file))
          .digest('hex'),
      })
      .where(eq(backupRuns.id, run.id));

    const id = await startRestore(admin.agent, run.id);
    expect(await ended(id)).toEqual({ status: 'failed', errorCode: 'encrypt', committed: false });
    expect(await flag()).toBeNull();
    await vi.waitFor(async () => expect((await admin.agent.get('/api/auth/me')).status).toBe(200), {
      timeout: 10_000,
      interval: 500,
    });
    const audit = await database.db.select().from(auditLog).where(eq(auditLog.action, 'backup.restore_failed'));
    expect(audit.filter((a) => a.actorId === admin.id).map((a) => a.metadata)).toContainEqual({
      error: 'encrypt',
      committed: false,
    });
  });
});
