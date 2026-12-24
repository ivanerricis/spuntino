import { createHash, randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { and, eq } from 'drizzle-orm';
import postgres from 'postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { BackupService, type BackupServiceDeps } from '../../src/server/backup/service';
import type { SmbClient, UploadState } from '../../src/server/backup/smb';
import { BackupError } from '../../src/server/backup/tools';
import { loadConfig } from '../../src/server/config';
import { createDatabase } from '../../src/server/db/client';
import { runMigrations } from '../../src/server/db/migrate';
import {
  auditLog,
  backupCopies,
  backupDestinations,
  backupRuns,
  backupSettings,
  emailSettings,
  userPreferences,
  users,
} from '../../src/server/db/schema';
import type { OutgoingMail } from '../../src/server/email/mailer';
import { EmailService } from '../../src/server/email/service';
import { createLogger } from '../../src/server/logger';
import { testDatabaseUrl } from './helpers/db';

const silent = { info() {}, warn() {}, error() {} };
const MIN = 60_000;

/** What happens after a backup: later copies, new attempts, messages to the admins. No external program needed. */
describe.skipIf(!testDatabaseUrl)('backups: copies made later, new attempts, notices', () => {
  const dbName = `spuntino_followup_${randomBytes(4).toString('hex')}_test`;
  let url: string;
  let database: ReturnType<typeof createDatabase>;
  let root: string;
  let clock: Date;
  let notices: string[];
  let uploads: Array<{ host: string; state: UploadState | undefined }>;
  let failUpload: BackupError | null;

  const smb: SmbClient = {
    test: async () => {},
    upload: async (target, _file, _name, _sha, state) => {
      uploads.push({ host: target.host, state: { ...state } });
      if (failUpload) throw failUpload;
    },
    download: async () => {},
    remove: async () => {},
  };
  const service = (over: Partial<BackupServiceDeps> = {}) =>
    new BackupService({
      db: database.db,
      logger: silent,
      databaseUrl: url,
      secretKey: Buffer.alloc(32, 7),
      backupDir: path.join(root, 'backups'),
      uploadsDir: path.join(root, 'uploads'),
      smb,
      retryDelayMs: 0,
      now: () => clock,
      notify: async (kind) => void notices.push(kind),
      ...over,
    });

  beforeAll(async () => {
    const admin = postgres(testDatabaseUrl!, { max: 1, onnotice: () => {} });
    await admin.unsafe(`CREATE DATABASE "${dbName}"`);
    await admin.end();
    const u = new URL(testDatabaseUrl!);
    u.pathname = `/${dbName}`;
    url = u.toString();
    await runMigrations(url);
    database = createDatabase(url, { max: 4 });
    root = await mkdtemp(path.join(tmpdir(), 'spuntino-followup-'));
    await mkdir(path.join(root, 'backups'));
  }, 60_000);
  afterAll(async () => {
    await database?.close();
    const admin = postgres(testDatabaseUrl!, { max: 1, onnotice: () => {} });
    await admin.unsafe(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
    await admin.end();
    if (root) await rm(root, { recursive: true, force: true });
  }, 60_000);
  beforeEach(async () => {
    clock = new Date(2026, 5, 10, 12, 0);
    notices = [];
    uploads = [];
    failUpload = null;
    await database.db.delete(backupRuns);
    await database.db.delete(backupDestinations);
    await database.db.delete(auditLog);
    await database.db.delete(backupSettings);
  });

  const nas = (own: BackupService, host: string, enabled = true) =>
    own.createDestination({
      kind: 'smb',
      name: host,
      enabled,
      host,
      share: 'x',
      path: '',
      domain: '',
      username: 'x',
      password: 'segreta',
    });

  /** A finished backup with its file, and one copy per entry. */
  let n = 0;
  async function finished(
    trigger: 'manual' | 'scheduled' | 'pre_update',
    copies: Array<{ destinationId: string; errorCode: string; attempts?: number }>,
    startedAt = clock,
  ) {
    const content = `archivio ${++n}`;
    const fileName = `spuntino-20260610-${String(100000 + n)}-${trigger}.tar.age`;
    const file = path.join(root, 'backups', fileName);
    await writeFile(file, content);
    const [run] = await database.db
      .insert(backupRuns)
      .values({
        trigger,
        status: 'success',
        startedAt,
        finishedAt: startedAt,
        destinationId: await service().localDestinationId(),
        fileName,
        sizeBytes: content.length,
        sha256: createHash('sha256').update(content).digest('hex'),
        appVersion: '1.7.0',
        schemaVersion: '0015_x',
      })
      .returning({ id: backupRuns.id });
    if (copies.length > 0)
      await database.db
        .insert(backupCopies)
        .values(copies.map((c) => ({ runId: run!.id, status: 'failed' as const, ...c })));
    return { id: run!.id, file };
  }
  const copiesOf = async (runId: string) =>
    (await service().overview()).runs.find((r) => r.id === runId)!.copies.map((c) => [c.destinationName, c.status]);

  describe('copies made later', () => {
    it('are made with the schedule off, only where they were promised, and only once', async () => {
      const own = service();
      const first = await nas(own, 'nas-a.test');
      const run = await finished('pre_update', [{ destinationId: first.id, errorCode: 'postponed' }]);
      // Added after the update: it was promised nothing.
      await nas(own, 'nas-b.test');
      expect(await copiesOf(run.id)).toEqual([['nas-a.test', 'waiting']]);
      expect(await own.resumeCopies()).toEqual({ copied: 1, failed: 0 });
      expect(uploads.map((u) => u.host)).toEqual(['nas-a.test']);
      // Nothing of this backup can be there yet.
      expect(uploads[0]!.state).toEqual({});
      expect(await copiesOf(run.id)).toEqual([['nas-a.test', 'success']]);
      expect(await own.resumeCopies()).toEqual({ copied: 0, failed: 0 });
      expect(uploads).toHaveLength(1);
      expect(notices).toEqual([]);
      const [entry] = await database.db.select().from(auditLog).where(eq(auditLog.action, 'backup.copied'));
      expect(entry).toMatchObject({ result: 'ok', actorId: null, targetId: run.id });
    });

    it('an interrupted copy is taken up again, looking for what it left, at most 3 times', async () => {
      const own = service();
      const dest = await nas(own, 'nas-a.test');
      const run = await finished('scheduled', []);
      await database.db.insert(backupCopies).values({ runId: run.id, destinationId: dest.id, attempts: 1 });
      expect(await own.markInterrupted()).toBe(0);
      expect(await own.resumeCopies()).toEqual({ copied: 1, failed: 0 });
      expect(uploads[0]!.state).toMatchObject({ started: true, renaming: true });

      await database.db.update(backupCopies).set({ status: 'failed', errorCode: 'interrupted', attempts: 3 });
      expect(await own.resumeCopies()).toEqual({ copied: 0, failed: 0 });
    });

    it('a copy that fails is reported, then waits for somebody', async () => {
      const own = service();
      const dest = await nas(own, 'nas-a.test');
      const run = await finished('pre_update', [{ destinationId: dest.id, errorCode: 'postponed' }]);
      failUpload = new BackupError('smb_auth');
      expect(await own.resumeCopies()).toEqual({ copied: 0, failed: 1 });
      expect(notices).toEqual(['backup_copy_failed']);
      expect(await own.resumeCopies()).toEqual({ copied: 0, failed: 0 });
      expect(notices).toHaveLength(1);

      failUpload = null;
      const { done } = await own.retryCopies(run.id, null);
      expect(await done).toEqual([{ destinationId: dest.id, status: 'success', errorCode: null }]);
      expect(await copiesOf(run.id)).toEqual([['nas-a.test', 'success']]);
      await expect(own.retryCopies(run.id, null)).rejects.toMatchObject({ code: 'not_found' });
    });

    it('a file that is gone or changed is never copied', async () => {
      const own = service();
      const dest = await nas(own, 'nas-a.test');
      const run = await finished('manual', [{ destinationId: dest.id, errorCode: 'network' }]);
      await writeFile(run.file, 'altro');
      const code = async () => {
        await (
          await own.retryCopies(run.id, null)
        ).done;
        return (await database.db.select().from(backupCopies).where(eq(backupCopies.runId, run.id)))[0]!.errorCode;
      };
      expect(await code()).toBe('checksum');
      await rm(run.file);
      expect(await code()).toBe('not_found');
      expect(uploads).toEqual([]);
    });

    it('leaves alone a destination that is off and a backup of days ago', async () => {
      const own = service();
      const off = await nas(own, 'nas-off.test', false);
      const on = await nas(own, 'nas-a.test');
      const run = await finished('pre_update', [{ destinationId: off.id, errorCode: 'postponed' }]);
      const old = await finished(
        'pre_update',
        [{ destinationId: on.id, errorCode: 'postponed' }],
        new Date(clock.getTime() - 25 * 60 * MIN),
      );
      expect(await own.resumeCopies()).toEqual({ copied: 0, failed: 0 });
      expect(await copiesOf(run.id)).toEqual([['nas-off.test', 'failed']]);
      const dto = (await own.overview()).runs.find((r) => r.id === old.id)!;
      expect(dto.copies[0]).toMatchObject({ status: 'failed', errorCode: 'interrupted' });
    });

    it('wait while another backup or restore holds the lock', async () => {
      const own = service();
      const dest = await nas(own, 'nas-a.test');
      const run = await finished('pre_update', [{ destinationId: dest.id, errorCode: 'postponed' }]);
      let release = () => {};
      const held = new Promise<void>((r) => (release = r));
      const slow = service({ smb: { ...smb, upload: () => held } });
      const { done } = await slow.retryCopies(run.id, null);
      const other = await finished('pre_update', [{ destinationId: dest.id, errorCode: 'postponed' }]);
      expect(await own.resumeCopies()).toEqual({ copied: 0, failed: 0 });
      await expect(own.retryCopies(other.id, null)).rejects.toMatchObject({ code: 'busy' });
      release();
      await done;
    });
  });

  describe('scheduled backups', () => {
    const SCHEDULE = { enabled: true, frequency: 'daily', timeLocal: '03:30', weekday: null, keepLast: 5 } as const;
    /** No space at all: every backup fails at once, without starting any program. */
    const full = () => service({ freeBytes: async () => 0 });
    const at = (h: number, m: number) => (clock = new Date(2026, 5, 11, h, m));
    const scheduledRuns = () => database.db.select().from(backupRuns).where(eq(backupRuns.trigger, 'scheduled'));

    it('are tried 3 times, then the admins are told once', async () => {
      const own = full();
      await own.saveSettings(SCHEDULE);
      at(3, 30);
      expect(await own.tick()).toEqual(expect.any(String));
      expect((await scheduledRuns())[0]).toMatchObject({ status: 'failed', errorCode: 'disk_full' });
      at(3, 44);
      expect(await own.tick()).toBeNull();
      at(3, 45);
      expect(await own.tick()).toEqual(expect.any(String));
      at(4, 44);
      expect(await own.tick()).toBeNull();
      expect(notices).toEqual([]);
      at(4, 45);
      expect(await own.tick()).toEqual(expect.any(String));
      expect(notices).toEqual(['backup_failed']);
      at(23, 0);
      expect(await own.tick()).toBeNull();
      expect(await scheduledRuns()).toHaveLength(3);
      expect(notices).toHaveLength(1);
    });

    it('are not tried again once a good backup exists', async () => {
      const own = full();
      await own.saveSettings(SCHEDULE);
      at(3, 30);
      await own.tick();
      at(3, 40);
      await finished('manual', []);
      at(12, 0);
      expect(await own.tick()).toBeNull();
      expect(notices).toEqual([]);
    });

    it('a last attempt cut off by a restart is told too', async () => {
      const own = full();
      await own.saveSettings(SCHEDULE);
      at(3, 30);
      await own.tick();
      at(3, 50);
      await own.tick();
      expect(await own.markInterrupted()).toBe(0);
      const running = () =>
        database.db.insert(backupRuns).values({
          trigger: 'scheduled',
          startedAt: clock,
          destinationId: null,
          appVersion: '1.7.0',
          schemaVersion: '0015_x',
        });
      at(5, 0);
      await running();
      expect(await own.markInterrupted()).toBe(1);
      expect(notices).toEqual(['backup_failed']);

      // The first attempt of another day has others after it; with the schedule off nobody is waiting.
      clock = new Date(2026, 5, 12, 3, 30);
      await running();
      expect(await own.markInterrupted()).toBe(1);
      await own.saveSettings({ ...SCHEDULE, enabled: false });
      await running();
      expect(await own.markInterrupted()).toBe(1);
      expect(notices).toHaveLength(1);
    });

    it('a notice that cannot be sent does not matter to the backup', async () => {
      const own = service({
        freeBytes: async () => 0,
        notify: async () => {
          throw new Error('smtp');
        },
      });
      await own.saveSettings(SCHEDULE);
      at(3, 30);
      await own.tick();
      at(3, 50);
      await own.tick();
      at(5, 0);
      expect(await own.tick()).toEqual(expect.any(String));
    });

    it('the page says when there is too little space, and nothing when the disk does not tell', async () => {
      expect((await full().overview()).destination).toMatchObject({ freeBytes: 0, low: true });
      expect((await service({ freeBytes: async () => null }).overview()).destination).toMatchObject({
        freeBytes: null,
        low: false,
      });
      const run = await finished('manual', []);
      expect(await (await full().testRestore(run.id, null)).done).toMatchObject({ errorCode: 'disk_full' });
    });
  });

  it('the message goes to the active admins with a confirmed address, each in their language', async () => {
    const sent: OutgoingMail[] = [];
    const mail = new EmailService({
      db: database.db,
      config: loadConfig({
        NODE_ENV: 'test',
        APP_BASE_URL: 'https://spuntino.test',
        DATABASE_URL: url,
        APP_SECRET_KEY: Buffer.alloc(32, 7).toString('base64'),
      }),
      logger: createLogger('silent'),
      now: () => clock,
      secretKey: Buffer.alloc(32, 7),
      transport: () => ({
        async sendMail(m) {
          if (m.to === 'rifiutato@example.test') throw new Error('550');
          sent.push(m);
        },
        close() {},
      }),
    });
    const person = (username: string, over: Partial<typeof users.$inferInsert> = {}) => ({
      username,
      passwordHash: 'x',
      email: `${username}@example.test`,
      emailVerifiedAt: clock,
      role: 'admin' as const,
      ...over,
    });
    const rows = await database.db
      .insert(users)
      .values([
        person('rifiutato'),
        person('anna'),
        person('bob'),
        person('spento', { status: 'disabled' }),
        person('nonconfermato', { emailVerifiedAt: null }),
        person('utente', { role: 'user' }),
      ])
      .returning({ id: users.id, username: users.username });
    const bob = rows.find((r) => r.username === 'bob')!.id;
    await database.db
      .insert(userPreferences)
      .values({ userId: bob, locale: 'en' })
      .onConflictDoUpdate({ target: userPreferences.userId, set: { locale: 'en' } });

    await mail.notifyAdmins('backup_failed');
    expect(sent).toEqual([]);
    await database.db
      .insert(emailSettings)
      .values({ id: 1, enabled: true, host: 'smtp.example.test', port: 587, fromAddress: 'no@example.test' })
      .onConflictDoUpdate({
        target: emailSettings.id,
        set: { enabled: true, host: 'smtp.example.test', fromAddress: 'no@example.test' },
      });
    await expect(mail.notifyAdmins('backup_failed')).rejects.toThrow('550');
    expect(sent.map((m) => m.to).sort()).toEqual(['anna@example.test', 'bob@example.test']);
    expect(sent.find((m) => m.to === 'anna@example.test')!.text).toContain(
      'https://spuntino.test/impostazioni/amministrazione/backup',
    );
    expect(sent.find((m) => m.to === 'bob@example.test')!.subject).toBe('The automatic Spuntino backup failed');
    await database.db.delete(users).where(and(eq(users.passwordHash, 'x')));
  });
});
