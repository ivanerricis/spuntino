import { createHash, randomBytes } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { finished } from 'node:stream/promises';
import { eq } from 'drizzle-orm';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAdmin } from '../../src/server/auth/users';
import { BackupService, DestinationInputError } from '../../src/server/backup/service';
import { createSmbClient, type SmbTarget } from '../../src/server/backup/smb';
import { createDatabase } from '../../src/server/db/client';
import { runMigrations } from '../../src/server/db/migrate';
import { backupCopies, backupDestinations, users } from '../../src/server/db/schema';
import {
  backupToolsAvailable,
  pgToolsDocker,
  smbAvailable,
  smbTestTarget,
  smbToolsDocker,
} from './helpers/backup-tools';
import { testDatabaseUrl } from './helpers/db';

const silent = { info() {}, warn() {}, error() {} };
const smbOk = smbAvailable();
const sha = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');
const folder = () => `spuntino-it/${randomBytes(4).toString('hex')}`;

describe.skipIf(!smbOk)('smbclient wrapper (real Samba)', () => {
  const smb = createSmbClient({ dockerContainer: smbToolsDocker });
  const target = (over: Partial<SmbTarget> = {}): SmbTarget => ({ ...smbTestTarget, path: folder(), ...over });
  let tmp: string;
  beforeAll(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), 'spuntino-smb-'));
  });
  afterAll(async () => {
    if (tmp) await rm(tmp, { recursive: true, force: true });
  });

  it('tests the connection, creating the missing folders', async () => {
    await expect(smb.test(target())).resolves.toBeUndefined();
  }, 30_000);

  it('classifies wrong password, missing share and unreachable server, each within 10 s', async () => {
    await expect(smb.test(target({ password: 'sbagliata' }))).rejects.toMatchObject({ code: 'smb_auth' });
    await expect(smb.test(target({ share: 'non-esiste' }))).rejects.toMatchObject({ code: 'smb_share' });
    const started = Date.now();
    const err = await smb.test(target({ host: '10.255.255.1' }), 4000).catch((e: unknown) => e);
    expect(['network', 'timeout']).toContain((err as { code: string }).code);
    expect(Date.now() - started).toBeLessThan(10_000);
  }, 60_000);

  it('uploads, verifies by reading back, downloads byte for byte and deletes', async () => {
    const t = target();
    const data = randomBytes(300_000);
    const local = path.join(tmp, 'a.bin');
    await writeFile(local, data);
    const name = 'spuntino-20261215-033000-manual.tar.age';
    await smb.upload(t, local, name, sha(data));
    const back = path.join(tmp, 'b.bin');
    const out = createWriteStream(back);
    await smb.download(t, name, out);
    await finished(out).catch(() => {});
    expect(sha(await readFile(back))).toBe(sha(data));
    // A wrong checksum is caught by the read-back.
    await expect(smb.upload(t, local, 'spuntino-20261215-033001-manual.tar.age', sha('altro'))).rejects.toMatchObject({
      code: 'verify_failed',
    });
    await smb.remove(t, name);
    await smb.remove(t, name); // already gone: fine
    await expect(smb.download(t, name, createWriteStream(path.join(tmp, 'c.bin')))).rejects.toMatchObject({
      code: 'smb_path',
    });
    // The refused copy is removed, name.part included.
    const refused = 'spuntino-20261215-033001-manual.tar.age';
    await expect(smb.download(t, refused, createWriteStream(path.join(tmp, 'd.bin')))).rejects.toMatchObject({
      code: 'smb_path',
    });
    // A file of that name from elsewhere (another server on the same folder) is neither replaced nor removed.
    const other = 'spuntino-20261215-033002-manual.tar.age';
    await smb.upload(t, local, other, sha(data));
    const mine = path.join(tmp, 'mine.bin');
    await writeFile(mine, 'another server');
    const state = {};
    for (let i = 0; i < 2; i++)
      await expect(smb.upload(t, mine, other, sha('another server'), state)).rejects.toMatchObject({
        code: 'smb_exists',
      });
    const kept = createWriteStream(path.join(tmp, 'e.bin'));
    await smb.download(t, other, kept);
    await finished(kept).catch(() => {});
    expect(sha(await readFile(path.join(tmp, 'e.bin')))).toBe(sha(data));
    await smb.remove(t, other);
    // Only names this app writes.
    await expect(smb.remove(t, 'altro.txt')).rejects.toMatchObject({ code: 'invalid_archive' });
  }, 60_000);
});

const enabled = Boolean(testDatabaseUrl) && smbOk && backupToolsAvailable();

/** Copies on the NAS, restore from the NAS and retention, on a throwaway database of its own. */
describe.skipIf(!enabled)('backup copies on the NAS', () => {
  const dbName = `spuntino_backup_smb_${randomBytes(4).toString('hex')}_test`;
  let url: string;
  let database: ReturnType<typeof createDatabase>;
  let root: string;
  let backupDir: string;
  let service: BackupService;
  const secretKey = randomBytes(32);
  const nasPath = folder();
  let destinationId: string;

  beforeAll(async () => {
    const admin = postgres(testDatabaseUrl!, { max: 1, onnotice: () => {} });
    await admin.unsafe(`CREATE DATABASE "${dbName}"`);
    await admin.end();
    const u = new URL(testDatabaseUrl!);
    u.pathname = `/${dbName}`;
    url = u.toString();
    await runMigrations(url);
    database = createDatabase(url, { max: 4 });
    root = await mkdtemp(path.join(os.tmpdir(), 'spuntino-backup-smb-'));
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
      smbDockerContainer: smbToolsDocker,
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

  it('saves a destination with the password encrypted and never returned', async () => {
    const dto = await service.createDestination({
      kind: 'smb',
      name: 'NAS casa',
      enabled: true,
      ...smbTestTarget,
      path: nasPath,
    });
    destinationId = dto.id;
    expect(dto).toMatchObject({ name: 'NAS casa', host: smbTestTarget.host, path: nasPath, passwordSet: true });
    expect(JSON.stringify(dto)).not.toContain(smbTestTarget.password);
    const [row] = await database.db.select().from(backupDestinations).where(eq(backupDestinations.id, dto.id));
    expect(row!.smbPasswordEnc!.includes(Buffer.from(smbTestTarget.password))).toBe(false);
    expect(await service.testDestination(dto.id, { kind: 'smb', ...smbTestTarget, path: nasPath })).toBeNull();
    const [tested] = await database.db.select().from(backupDestinations).where(eq(backupDestinations.id, dto.id));
    expect(tested).toMatchObject({ lastTestOk: true, lastTestError: null });
  }, 30_000);

  it('needs the password again to point the stored one at another server', async () => {
    const change = {
      kind: 'smb' as const,
      name: 'NAS casa',
      enabled: true,
      ...smbTestTarget,
      path: nasPath,
      password: null,
    };
    await expect(service.updateDestination(destinationId, { ...change, host: 'altro-nas' })).rejects.toBeInstanceOf(
      DestinationInputError,
    );
    // Same server and account: the stored password is kept.
    await expect(service.updateDestination(destinationId, change)).resolves.toMatchObject({
      dto: { passwordSet: true },
    });
  });

  it('copies every backup to the NAS, verified, and restores from there when the local file is gone', async () => {
    const { runId, done } = await service.backup({ trigger: 'manual' });
    const outcome = await done;
    expect(outcome.status).toBe('success');
    expect(outcome.copies).toEqual([{ destinationId, status: 'success', errorCode: null }]);
    const [copy] = await database.db.select().from(backupCopies).where(eq(backupCopies.runId, runId));
    expect(copy).toMatchObject({ status: 'success', attempts: 1 });
    expect(copy!.verifiedAt).not.toBeNull();

    await rm(path.join(backupDir, outcome.fileName!));
    const overview = await service.overview();
    expect(overview.runs.find((r) => r.id === runId)).toMatchObject({
      local: false,
      available: true,
      copies: [{ destinationName: 'NAS casa', status: 'success' }],
    });
    expect(await service.hasFile(runId)).toBe(true);

    await createAdmin(database.db, 'bruno');
    const restore = await service.restore({ runId }, { actorId: null });
    await expect(restore.done).resolves.toEqual({ status: 'success', errorCode: null, committed: true });
    const names = (await database.db.select({ u: users.username }).from(users)).map((r) => r.u);
    expect(names).toEqual(['anna']);
    // The copy records survive the restore, and nothing fetched is left behind.
    expect(await database.db.select().from(backupCopies).where(eq(backupCopies.runId, runId))).toHaveLength(1);
    expect((await readdir(backupDir)).filter((f) => f.startsWith('.fetch-'))).toEqual([]);
  }, 240_000);

  it('a NAS that refuses the login fails the copy, not the backup', async () => {
    await database.db
      .update(backupDestinations)
      .set({ smbPasswordEnc: (await import('../../src/server/auth/secret-box')).encrypt(secretKey, 'sbagliata') })
      .where(eq(backupDestinations.id, destinationId));
    const { done } = await service.backup({ trigger: 'manual' });
    const outcome = await done;
    expect(outcome.status).toBe('success');
    // Not a network error: no retries.
    expect(outcome.copies).toEqual([{ destinationId, status: 'failed', errorCode: 'smb_auth' }]);
    const failed = await database.db.select().from(backupCopies).where(eq(backupCopies.status, 'failed'));
    expect(failed[0]).toMatchObject({ attempts: 1, errorCode: 'smb_auth' });
    // Put the right password back.
    await service.updateDestination(destinationId, {
      kind: 'smb',
      name: 'NAS casa',
      enabled: true,
      ...smbTestTarget,
      path: nasPath,
    });
  }, 120_000);

  it('keeps only the newest N copies on the NAS too', async () => {
    await service.saveSettings({ enabled: false, frequency: 'daily', timeLocal: '03:30', weekday: null, keepLast: 1 });
    const { done } = await service.backup({ trigger: 'manual' });
    expect((await done).copies[0]?.status).toBe('success');
    const ok = await database.db.select().from(backupCopies).where(eq(backupCopies.status, 'success'));
    expect(ok).toHaveLength(1);
    // Here too, plus the safety copy of the restore above, which has its own limit.
    const files = (await readdir(backupDir)).filter((f) => f.endsWith('.tar.age'));
    expect(files.filter((f) => f.includes('-manual.'))).toHaveLength(1);
    expect(files).toHaveLength(2);
  }, 120_000);
});
