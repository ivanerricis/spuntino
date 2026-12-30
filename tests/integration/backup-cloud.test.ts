import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { eq, inArray } from 'drizzle-orm';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseRcloneSection, type BackupDestinationDto, type BackupOverview } from '@shared/backup';
import { createAdmin } from '../../src/server/auth/users';
import { decrypt } from '../../src/server/auth/secret-box';
import { createCloudClient, type CloudClient, type CloudTarget } from '../../src/server/backup/rclone';
import { BackupService } from '../../src/server/backup/service';
import { createDatabase } from '../../src/server/db/client';
import { runMigrations } from '../../src/server/db/migrate';
import { auditLog, backupCopies, backupDestinations, backupRuns, users } from '../../src/server/db/schema';
import {
  backupToolsAvailable,
  cloudAvailable,
  cloudConfig,
  cloudTest,
  pgToolsDocker,
  rcloneToolsDocker,
} from './helpers/backup-tools';
import { elevate, loginAdmin, setupApi, type ApiFixture } from './helpers/api';
import { authDatabaseUrl, testDatabaseUrl } from './helpers/db';

const silent = { info() {}, warn() {}, error() {} };
const cloudOk = cloudAvailable();
const folder = () => `${cloudTest.bucket}/it/${randomBytes(4).toString('hex')}`;
const section = (over: Parameters<typeof cloudConfig>[0] = {}) => {
  const parsed = parseRcloneSection(cloudConfig(over));
  if (!parsed.ok) throw new Error('config di prova non valida');
  return parsed.text;
};

describe.skipIf(!cloudOk)('rclone wrapper (real MinIO)', () => {
  let tmp: string;
  let cloud: ReturnType<typeof createCloudClient>;
  const target = (over: Partial<CloudTarget> = {}): CloudTarget => ({
    config: section(),
    backend: 's3',
    path: folder(),
    ...over,
  });
  beforeAll(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), 'spuntino-cloud-'));
    cloud = createCloudClient({ cacheDir: path.join(tmp, 'cache'), dockerContainer: rcloneToolsDocker });
  });
  afterAll(async () => {
    if (tmp) await rm(tmp, { recursive: true, force: true });
  });

  it('tests the connection', async () => {
    await expect(cloud.test(target())).resolves.toBeUndefined();
  }, 60_000);

  it('classifies wrong secret, missing bucket and unreachable server', async () => {
    await expect(cloud.test(target({ config: section({ secretKey: 'sbagliata-davvero' }) }))).rejects.toMatchObject({
      code: 'cloud_auth',
    });
    await expect(cloud.test(target({ path: 'bucket-che-non-esiste/x' }))).rejects.toMatchObject({
      code: 'cloud_path',
    });
    const err = await cloud
      .test(target({ config: section({ endpoint: 'http://nessuno.invalid:9000' }) }), 20_000)
      .catch((e: unknown) => e);
    expect(['network', 'timeout']).toContain((err as { code: string }).code);
  }, 90_000);

  it('uploads, verifies, downloads byte for byte and deletes', async () => {
    const t = target();
    const data = randomBytes(300_000);
    const local = path.join(tmp, 'a.bin');
    await writeFile(local, data);
    const name = 'spuntino-20261215-033000-manual.tar.age';
    await cloud.upload(t, local, name);
    const back = path.join(tmp, 'b.bin');
    await cloud.download(t, name, back);
    expect((await readFile(back)).equals(data)).toBe(true);
    // Wrong credentials must not look like "already gone", or retention would forget a file that is still there.
    const wrong = { ...t, config: section({ secretKey: 'sbagliata-davvero' }) };
    await expect(cloud.remove(wrong, name)).rejects.toMatchObject({ code: 'cloud_auth' });
    await expect(cloud.download(wrong, name, path.join(tmp, 'w.bin'))).rejects.toMatchObject({ code: 'cloud_auth' });
    await cloud.remove(t, name);
    await cloud.remove(t, name); // already gone: fine
    await cloud.remove(target(), name); // folder never created: fine
    await expect(cloud.download(t, name, path.join(tmp, 'c.bin'))).rejects.toMatchObject({ code: 'not_found' });
    // A file of that name from elsewhere (another server on the same folder) is neither replaced nor removed.
    const other = path.join(tmp, 'o.bin');
    await writeFile(other, 'another server');
    await cloud.upload(t, other, name);
    await expect(cloud.upload(t, local, name)).rejects.toMatchObject({ code: 'cloud_exists' });
    await cloud.download(t, name, path.join(tmp, 'kept.bin'));
    expect(await readFile(path.join(tmp, 'kept.bin'), 'utf8')).toBe('another server');
    await cloud.remove(t, name);
    // A folder not created yet: the name is free.
    await expect(cloud.upload(target(), local, name)).resolves.toBeUndefined();
    // Only names this app writes.
    await expect(cloud.remove(t, 'altro.txt')).rejects.toMatchObject({ code: 'invalid_archive' });
  }, 90_000);

  it('a copy cut off while renaming: kept if it had arrived, refused if different, sent if missing', async () => {
    const t = target();
    const name = 'spuntino-20261215-043000-manual.tar.age';
    const local = path.join(tmp, 'r.bin');
    await writeFile(local, randomBytes(50_000));
    // Nothing there: it is sent.
    await cloud.upload(t, local, name, { started: true, renaming: true });
    const back = path.join(tmp, 'r-back.bin');
    await cloud.download(t, name, back);
    expect((await readFile(back)).equals(await readFile(local))).toBe(true);
    // Already there and equal: done. Without `renaming` the same name is refused (see above).
    await expect(cloud.upload(t, local, name, { started: true, renaming: true })).resolves.toBeUndefined();
    // Already there but different: not taken for a good copy, and not removed.
    const other = path.join(tmp, 'r-other.bin');
    await writeFile(other, randomBytes(50_000));
    await expect(cloud.upload(t, other, name, { started: true, renaming: true })).rejects.toMatchObject({
      code: 'verify_failed',
    });
    await cloud.download(t, name, back);
    expect((await readFile(back)).equals(await readFile(local))).toBe(true);
  }, 120_000);
});

const enabled = Boolean(testDatabaseUrl) && cloudOk && backupToolsAvailable();

/** Copies on the cloud, restore from there and retention, on a throwaway database of its own. */
describe.skipIf(!enabled)('backup copies on the cloud', () => {
  const dbName = `spuntino_backup_cloud_${randomBytes(4).toString('hex')}_test`;
  let url: string;
  let database: ReturnType<typeof createDatabase>;
  let root: string;
  let backupDir: string;
  let service: BackupService;
  const secretKey = randomBytes(32);
  const cloudPath = folder();
  let destinationId: string;

  const form = (over: { config?: string | null; path?: string } = {}) => ({
    kind: 'cloud' as const,
    name: 'S3 di prova',
    enabled: true,
    config: cloudConfig() as string | null,
    path: cloudPath,
    ...over,
  });
  const stored = async () => {
    const [row] = await database.db.select().from(backupDestinations).where(eq(backupDestinations.id, destinationId));
    return { row: row!, config: decrypt(secretKey, row!.cloudConfigEnc!) };
  };

  beforeAll(async () => {
    const admin = postgres(testDatabaseUrl!, { max: 1, onnotice: () => {} });
    await admin.unsafe(`CREATE DATABASE "${dbName}"`);
    await admin.end();
    const u = new URL(testDatabaseUrl!);
    u.pathname = `/${dbName}`;
    url = u.toString();
    await runMigrations(url);
    database = createDatabase(url, { max: 4 });
    root = await mkdtemp(path.join(os.tmpdir(), 'spuntino-backup-cloud-'));
    backupDir = path.join(root, 'backups');
    const uploadsDir = path.join(root, 'lib', 'uploads');
    await mkdir(uploadsDir, { recursive: true });
    service = new BackupService({
      db: database.db,
      logger: silent,
      databaseUrl: url,
      secretKey,
      backupDir,
      uploadsDir,
      dockerContainer: pgToolsDocker,
      rcloneDockerContainer: rcloneToolsDocker,
      retryDelayMs: 0,
    });
    await createAdmin(database.db, 'anna');
  }, 60_000);

  afterAll(async () => {
    await database?.close();
    const admin = postgres(testDatabaseUrl!, { max: 1, onnotice: () => {} });
    await admin.unsafe(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
    await admin.end();
    if (root) await rm(root, { recursive: true, force: true });
  }, 60_000);

  it('saves the configuration encrypted and never returns it', async () => {
    const dto = await service.createDestination(form());
    destinationId = dto.id;
    expect(dto).toMatchObject({ kind: 'cloud', backend: 's3', provider: 'Minio', path: cloudPath, configSet: true });
    expect(JSON.stringify([dto, await service.overview()])).not.toContain(cloudTest.secretKey);
    const { row, config } = await stored();
    expect(row.cloudConfigEnc!.includes(Buffer.from('secret_access_key'))).toBe(false);
    expect(config).toBe(section());
    expect(await service.testDestination(dto.id, form({ config: null }))).toBeNull();
    expect((await stored()).row).toMatchObject({ lastTestOk: true, lastTestError: null });
  }, 60_000);

  it('keeps the stored configuration when none is typed, replaces it when one is', async () => {
    const before = (await stored()).row.cloudConfigEnc!;
    const moved = await service.updateDestination(destinationId, form({ config: null, path: `${cloudPath}/b` }));
    expect(moved).toMatchObject({ dto: { path: `${cloudPath}/b` }, changed: ['cloudPath'] });
    expect((await stored()).row.cloudConfigEnc!.equals(before)).toBe(true);

    const replaced = await service.updateDestination(
      destinationId,
      form({ config: cloudConfig({ secretKey: 'sbagliata-davvero' }) }),
    );
    expect(replaced?.changed).toEqual(['cloudPath', 'config']);
    expect((await stored()).config).toContain('sbagliata-davvero');
    // A pasted configuration is tried without touching the stored one.
    expect(await service.testDestination(destinationId, form())).toBeNull();
    expect((await stored()).config).toContain('sbagliata-davvero');
    expect(await service.testDestination(destinationId, form({ config: null }))).toBe('cloud_auth');
    await service.updateDestination(destinationId, form());

    await expect(service.createDestination(form({ config: null }))).rejects.toMatchObject({ field: 'config' });
    await expect(
      service.createDestination(form({ config: '[x]\ntype = drive\nservice_account_file = /etc/passwd\n' })),
    ).rejects.toMatchObject({ field: 'config' });
    // The kind of a destination never changes.
    const nas = { kind: 'smb' as const, name: 'x', enabled: true, host: 'h', share: 's', path: '', domain: '' };
    expect(await service.updateDestination(destinationId, { ...nas, username: 'u', password: 'p' })).toBeNull();
    await expect(
      service.testDestination(destinationId, { ...nas, username: 'u', password: 'p' }),
    ).rejects.toMatchObject({ code: 'not_found' });
  }, 90_000);

  it('copies every backup to the cloud, verified, and restores from there when the local file is gone', async () => {
    const { runId, done } = await service.backup({ trigger: 'manual' });
    const outcome = await done;
    expect(outcome.status).toBe('success');
    expect(outcome.copies).toEqual([{ destinationId, status: 'success', errorCode: null }]);
    const [copy] = await database.db.select().from(backupCopies).where(eq(backupCopies.runId, runId));
    expect(copy!.verifiedAt).not.toBeNull();

    await rm(path.join(backupDir, outcome.fileName!));
    const overview = await service.overview();
    expect(overview.runs.find((r) => r.id === runId)).toMatchObject({
      local: false,
      available: true,
      copies: [{ destinationName: 'S3 di prova', status: 'success' }],
    });
    expect(await service.hasFile(runId)).toBe(true);
    const file = await service.runFile(runId);
    expect(file.sizeBytes).toBeGreaterThan(0);
    await file.cleanup();

    await createAdmin(database.db, 'bruno');
    const restore = await service.restore({ runId }, { actorId: null });
    await expect(restore.done).resolves.toEqual({ status: 'success', errorCode: null, committed: true });
    const names = (await database.db.select({ u: users.username }).from(users)).map((r) => r.u);
    expect(names).toEqual(['anna']);
    expect((await stored()).config).toBe(section());
    expect((await readdir(backupDir)).filter((f) => f.startsWith('.fetch-'))).toEqual([]);
  }, 240_000);

  it('a cloud that refuses the keys fails the copy, not the backup', async () => {
    await service.updateDestination(destinationId, form({ config: cloudConfig({ secretKey: 'sbagliata-davvero' }) }));
    const { done } = await service.backup({ trigger: 'manual' });
    const outcome = await done;
    expect(outcome.status).toBe('success');
    expect(outcome.copies).toEqual([{ destinationId, status: 'failed', errorCode: 'cloud_auth' }]);
    const failed = await database.db.select().from(backupCopies).where(eq(backupCopies.status, 'failed'));
    expect(failed[0]).toMatchObject({ attempts: 1, errorCode: 'cloud_auth' });
    await service.updateDestination(destinationId, form());
  }, 120_000);

  it('keeps only the newest N copies on the cloud too', async () => {
    const kept = await database.db.select().from(backupCopies).where(eq(backupCopies.status, 'success'));
    expect(kept.length).toBeGreaterThan(0);
    await service.saveSettings({ enabled: false, frequency: 'daily', timeLocal: '03:30', weekday: null, keepLast: 1 });
    const { done } = await service.backup({ trigger: 'manual' });
    expect((await done).copies[0]?.status).toBe('success');
    const ok = await database.db.select().from(backupCopies).where(eq(backupCopies.status, 'success'));
    expect(ok).toHaveLength(1);
    // Here too, plus the safety copy of the restore above, which has its own limit.
    const files = (await readdir(backupDir)).filter((f) => f.endsWith('.tar.age'));
    expect(files.filter((f) => f.includes('-manual.'))).toHaveLength(1);
    expect(files).toHaveLength(2);
  }, 180_000);

  it('saves a refreshed token, unless the configuration was edited meanwhile', async () => {
    const refreshed = section().replace('type = s3', 'type = s3\nsession_token = rinnovato');
    const fake = (onTest: (t: CloudTarget) => Promise<void>): CloudClient => ({
      test: onTest,
      upload: async () => {},
      download: async () => {},
      remove: async () => {},
    });
    const withFake = (cloud: CloudClient) =>
      new BackupService({
        db: database.db,
        logger: silent,
        databaseUrl: url,
        secretKey,
        backupDir,
        uploadsDir: path.join(root, 'lib', 'uploads'),
        cloud,
      });
    // rclone rewrote the token during the operation: the new section is stored, encrypted.
    await withFake(fake(async (t) => t.onConfigChange!(refreshed))).testDestination(
      destinationId,
      form({ config: null }),
    );
    expect((await stored()).config).toBe(refreshed);
    // The admin saved a new configuration while the operation ran: the stale token must not overwrite it.
    await withFake(
      fake(async (t) => {
        await service.updateDestination(destinationId, form());
        await t.onConfigChange!(refreshed);
      }),
    ).testDestination(destinationId, form({ config: null }));
    expect((await stored()).config).toBe(section());
    // Testing without a configuration needs a saved one.
    await expect(service.testDestination(null, form({ config: null }))).rejects.toMatchObject({ field: 'config' });
  }, 60_000);

  it('refuses a cloud copy that does not match the backup', async () => {
    const [copy] = await database.db
      .select({ runId: backupRuns.id, fileName: backupRuns.fileName })
      .from(backupCopies)
      .innerJoin(backupRuns, eq(backupCopies.runId, backupRuns.id))
      .where(eq(backupCopies.status, 'success'));
    await rm(path.join(backupDir, copy!.fileName!));
    const tampered = new BackupService({
      db: database.db,
      logger: silent,
      databaseUrl: url,
      secretKey,
      backupDir,
      uploadsDir: path.join(root, 'lib', 'uploads'),
      retryDelayMs: 0,
      cloud: {
        test: async () => {},
        upload: async () => {},
        download: async (_t, _name, out) => writeFile(out, 'non è il backup'),
        remove: async () => {},
      },
    });
    await expect(tampered.runFile(copy!.runId)).rejects.toMatchObject({ code: 'checksum' });
    expect((await readdir(backupDir)).filter((f) => f.startsWith('.fetch-'))).toEqual([]);
  }, 60_000);

  it('removes the destination with its copy records', async () => {
    expect(await service.deleteDestination(destinationId)).toBe(true);
    expect(await database.db.select().from(backupCopies)).toEqual([]);
  });
});

/** The routes, on the shared test database. The connection test needs MinIO; the rest does not. */
describe.skipIf(!testDatabaseUrl)('cloud destinations API', { timeout: 60_000 }, () => {
  let fx: ApiFixture;
  let backupDir: string;
  const name = `Cloud ${randomBytes(4).toString('hex')}`;
  beforeAll(async () => {
    backupDir = await mkdtemp(path.join(os.tmpdir(), 'spuntino-cloud-api-'));
    fx = await setupApi({
      env: {
        DATABASE_URL: authDatabaseUrl(testDatabaseUrl!),
        BACKUP_DIR: backupDir,
        ...(pgToolsDocker ? { PG_TOOLS_DOCKER: pgToolsDocker } : {}),
        ...(rcloneToolsDocker ? { RCLONE_TOOLS_DOCKER: rcloneToolsDocker } : {}),
      },
    });
  }, 60_000);
  afterAll(async () => {
    await fx?.t.db.delete(backupDestinations).where(inArray(backupDestinations.name, [name]));
    await fx?.close();
    await rm(backupDir, { recursive: true, force: true });
  });

  it('refuses other backends, stores and audits without the configuration', async () => {
    const admin = await loginAdmin(fx.t);
    await elevate(admin.agent, admin.password, admin.secret);
    const base = { kind: 'cloud', name, enabled: false, config: cloudConfig(), path: folder() };

    const local = await admin.agent.post('/api/admin/backups/destinations', {
      ...base,
      config: '[x]\ntype = local\n',
      path: '../etc',
    });
    expect(local.status).toBe(400);
    expect(local.body.error?.fields).toEqual({
      config: 'admin.errors.cloud_backend',
      path: 'admin.errors.cloud_path',
    });
    const none = await admin.agent.post('/api/admin/backups/destinations', { ...base, config: null });
    expect(none.body.error?.fields).toEqual({ config: 'admin.errors.cloud_config' });

    const created = await admin.agent.post<BackupDestinationDto>('/api/admin/backups/destinations', base);
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ kind: 'cloud', name, backend: 's3', configSet: true });
    const id = created.body.id;
    const overview = await admin.agent.get<BackupOverview>('/api/admin/backups');
    expect(JSON.stringify([created.body, overview.body])).not.toContain(cloudTest.secretKey);

    const renamed = await admin.agent.put<BackupDestinationDto>(`/api/admin/backups/destinations/${id}`, {
      ...base,
      config: null,
      path: `${base.path}/x`,
    });
    expect(renamed.body).toMatchObject({ path: `${base.path}/x` });

    if (cloudOk) {
      const tested = await admin.agent.post('/api/admin/backups/destinations/test', {
        ...base,
        destinationId: id,
        config: null,
      });
      expect(tested.body).toEqual({ ok: true, errorCode: null });
    }
    expect((await admin.agent.send('DELETE', `/api/admin/backups/destinations/${id}`)).status).toBe(204);

    const entries = (await fx.t.db.select().from(auditLog).where(eq(auditLog.actorId, admin.id))).filter((e) =>
      e.action.startsWith('backup.destination_'),
    );
    expect(entries.length).toBeGreaterThanOrEqual(3);
    for (const entry of entries) expect(entry.metadata).toMatchObject({ kind: 'cloud' });
    expect(JSON.stringify(entries.map((e) => e.metadata))).not.toContain(cloudTest.secretKey);
  });
});
