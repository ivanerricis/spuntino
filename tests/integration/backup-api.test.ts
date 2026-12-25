import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BackupDestinationDto, BackupOverview } from '@shared/backup';
import { auditLog, backupCopies, backupDestinations } from '../../src/server/db/schema';
import {
  backupToolsAvailable,
  pgToolsDocker,
  smbAvailable,
  smbTestTarget,
  smbToolsDocker,
} from './helpers/backup-tools';
import { elevate, loginAdmin, loginUser, setupApi, type ApiFixture } from './helpers/api';
import { authDatabaseUrl, testDatabaseUrl } from './helpers/db';

const UUID = '00000000-0000-7000-8000-000000000000';
const tools = Boolean(testDatabaseUrl) && backupToolsAvailable();

/**
 * Backup API on the shared test database. A backup only reads it (pg_dump); a restore would replace every
 * table, so here restores are only validated and refused, never started (see backup.test.ts for the real one).
 */
describe.skipIf(!testDatabaseUrl)('backup API', { timeout: 60_000 }, () => {
  let fx: ApiFixture;
  let backupDir: string;
  beforeAll(async () => {
    backupDir = await mkdtemp(path.join(tmpdir(), 'spuntino-backups-'));
    fx = await setupApi({
      env: {
        DATABASE_URL: authDatabaseUrl(testDatabaseUrl!),
        BACKUP_DIR: backupDir,
        ...(pgToolsDocker ? { PG_TOOLS_DOCKER: pgToolsDocker } : {}),
        ...(smbToolsDocker ? { SMB_TOOLS_DOCKER: smbToolsDocker } : {}),
      },
    });
  }, 60_000);
  afterAll(async () => {
    await fx?.close();
    await rm(backupDir, { recursive: true, force: true });
  });

  const lastAudit = async (action: string, actorId: string) =>
    (await fx.t.db.select().from(auditLog).where(eq(auditLog.action, action)))
      .filter((e) => e.actorId === actorId)
      .sort((a, b) => +b.at - +a.at)[0];

  describe('RBAC: a plain user gets 403 everywhere', () => {
    const routes: [string, string, unknown?][] = [
      ['GET', '/api/admin/backups'],
      ['PUT', '/api/admin/backups/settings', {}],
      ['POST', '/api/admin/backups/run'],
      ['POST', `/api/admin/backups/${UUID}/download`],
      ['GET', `/api/admin/backups/${UUID}/file`],
      ['POST', `/api/admin/backups/${UUID}/restore`, { confirm: 'RIPRISTINA' }],
      ['POST', `/api/admin/backups/${UUID}/copies`],
      ['POST', `/api/admin/backups/${UUID}/restore-test`],
      ['POST', '/api/admin/backups/destinations', {}],
      ['PUT', `/api/admin/backups/destinations/${UUID}`, {}],
      ['DELETE', `/api/admin/backups/destinations/${UUID}`],
      ['POST', '/api/admin/backups/destinations/test', {}],
    ];
    it.each(routes)('%s %s', async (method, url, body) => {
      const { agent, password } = await loginUser(fx.t);
      await elevate(agent, password);
      const res = await agent.send(method, url, body);
      expect(res.status).toBe(403);
      expect(res.body.error?.code).toBe('auth.forbidden');
    });
    it('anonymous gets 401', async () => {
      expect((await fx.t.agent().get('/api/admin/backups')).status).toBe(401);
    });
  });

  it('reading needs only the admin role, every action a fresh re-authentication', async () => {
    const admin = await loginAdmin(fx.t);
    const res = await admin.agent.get<BackupOverview>('/api/admin/backups');
    expect(res.status).toBe(200);
    expect(res.body.destination.path).toBe(backupDir);
    expect(res.body.settings).toMatchObject({ frequency: expect.any(String), keepLast: expect.any(Number) });
    expect(res.body.timeZone).toBeTruthy();
    for (const [method, url, body] of [
      [
        'PUT',
        '/api/admin/backups/settings',
        { enabled: false, frequency: 'daily', timeLocal: '03:30', weekday: null, keepLast: 14 },
      ],
      ['POST', '/api/admin/backups/run', undefined],
      ['POST', `/api/admin/backups/${UUID}/restore`, { confirm: 'RIPRISTINA' }],
    ] as const) {
      const r = await admin.agent.send(method, url, body);
      expect(r.status).toBe(403);
      expect(r.body.error?.code).toBe('auth.reauth_required');
    }
  });

  it('validates and saves the schedule, with the next run and an audit entry', async () => {
    const admin = await loginAdmin(fx.t);
    await elevate(admin.agent, admin.password, admin.secret);
    const weekly = await admin.agent.put('/api/admin/backups/settings', {
      enabled: true,
      frequency: 'weekly',
      timeLocal: '25:00',
      weekday: null,
      keepLast: 0,
    });
    expect(weekly.status).toBe(400);
    expect(weekly.body.error?.fields).toMatchObject({
      timeLocal: 'admin.errors.backup_time',
      keepLast: 'admin.errors.backup_keep',
    });
    const ok = await admin.agent.put<BackupOverview>('/api/admin/backups/settings', {
      enabled: true,
      frequency: 'weekly',
      timeLocal: '04:15',
      weekday: 7,
      keepLast: 10,
    });
    expect(ok.status).toBe(200);
    expect(ok.body.settings).toEqual({
      enabled: true,
      frequency: 'weekly',
      timeLocal: '04:15',
      weekday: 7,
      keepLast: 10,
    });
    expect(new Date(ok.body.nextRunAt!).getDay()).toBe(0);
    const entry = await lastAudit('backup.settings_changed', admin.id);
    expect(entry?.metadata).toMatchObject({ changed: expect.arrayContaining(['frequency', 'timeLocal']) });
    // Leave the shared row as the default: disabled, daily.
    await admin.agent.put('/api/admin/backups/settings', {
      enabled: false,
      frequency: 'daily',
      timeLocal: '03:30',
      weekday: null,
      keepLast: 7,
    });
  });

  it('refuses a restore without the confirmation word, or of an unknown backup', async () => {
    const admin = await loginAdmin(fx.t);
    await elevate(admin.agent, admin.password, admin.secret);
    const word = await admin.agent.post(`/api/admin/backups/${UUID}/restore`, { confirm: 'ripristina' });
    expect(word.status).toBe(400);
    expect(word.body.error?.fields).toEqual({ confirm: 'admin.errors.confirm_word' });
    expect((await admin.agent.post(`/api/admin/backups/${UUID}/restore`, { confirm: 'RIPRISTINA' })).status).toBe(404);
    expect((await admin.agent.post('/api/admin/backups/nope/restore', { confirm: 'RIPRISTINA' })).status).toBe(404);
    expect((await admin.agent.post(`/api/admin/backups/${UUID}/download`)).status).toBe(404);
  });

  it('answers 404 when there is no copy to make again or no backup to test', async () => {
    const admin = await loginAdmin(fx.t);
    await elevate(admin.agent, admin.password, admin.secret);
    for (const action of ['copies', 'restore-test']) {
      expect((await admin.agent.send('POST', `/api/admin/backups/${UUID}/${action}`)).status).toBe(404);
      expect((await admin.agent.send('POST', `/api/admin/backups/x/${action}`)).status).toBe(404);
    }
  });

  it('answers 404 for an unknown restore status (public route)', async () => {
    const res = await fx.t.agent().get(`/api/maintenance/restore/${UUID}`);
    expect(res.status).toBe(404);
  });

  it.skipIf(!tools)(
    'runs a backup now and downloads the encrypted file',
    async () => {
      const admin = await loginAdmin(fx.t);
      await elevate(admin.agent, admin.password, admin.secret);
      const start = await admin.agent.post<{ runId: string }>('/api/admin/backups/run');
      expect(start.status).toBe(202);
      const { runId } = start.body;

      let run: BackupOverview['runs'][number] | undefined;
      for (let i = 0; i < 120; i++) {
        const res = await admin.agent.get<BackupOverview>('/api/admin/backups');
        run = res.body.runs.find((r) => r.id === runId);
        if (run && run.status !== 'running') break;
        await new Promise((r) => setTimeout(r, 500));
      }
      expect(run).toMatchObject({ status: 'success', trigger: 'manual', available: true, errorCode: null });

      const prepare = await admin.agent.post<{ url: string }>(`/api/admin/backups/${runId}/download`);
      expect(prepare.status).toBe(200);
      expect(prepare.body.url).toBe(`/api/admin/backups/${runId}/file`);
      const file = await admin.agent.raw('GET', prepare.body.url);
      expect(file.status).toBe(200);
      expect(file.headers.get('content-disposition')).toContain(run!.fileName!);
      const bytes = file.bytes;
      expect(bytes.subarray(0, 21).toString()).toBe('age-encryption.org/v1');
      expect(bytes.length).toBe(run!.sizeBytes);
      expect(await lastAudit('backup.created', admin.id)).toMatchObject({ targetId: runId });
      expect(await lastAudit('backup.downloaded', admin.id)).toMatchObject({ targetId: runId });

      const overview = async () => (await admin.agent.get<BackupOverview>('/api/admin/backups')).body;
      expect((await admin.agent.post(`/api/admin/backups/${runId}/restore-test`)).status).toBe(202);
      await expect
        .poll(async () => (await overview()).restoreTest, { timeout: 60_000 })
        .toMatchObject({ runId, status: 'success' });
      await expect.poll(() => lastAudit('backup.restore_tested', admin.id)).toMatchObject({ targetId: runId });

      // A copy that failed earlier, on a host that does not exist: it is made again, and fails again.
      const nas = await admin.agent.post('/api/admin/backups/destinations', {
        kind: 'smb',
        name: 'NAS assente',
        enabled: true,
        host: 'nessuno.invalid',
        share: 'x',
        path: '',
        domain: '',
        username: 'x',
        password: 'segreta',
      });
      expect(nas.status).toBe(201);
      try {
        const [dest] = await fx.t.db
          .select({ id: backupDestinations.id })
          .from(backupDestinations)
          .where(eq(backupDestinations.name, 'NAS assente'));
        const failed = { runId, destinationId: dest!.id, status: 'failed' as const, errorCode: 'timeout' };
        await fx.t.db.insert(backupCopies).values(failed);
        expect((await admin.agent.post(`/api/admin/backups/${runId}/copies`)).status).toBe(202);
        await expect
          .poll(
            async () =>
              (await overview()).runs
                .find((r) => r.id === runId)
                ?.copies.map((c) => [c.status, c.errorCode === 'timeout']),
            {
              timeout: 90_000,
            },
          )
          .toEqual([['failed', false]]);
        await expect.poll(() => lastAudit('backup.copied', admin.id)).toMatchObject({ targetId: runId });
      } finally {
        await fx.t.db.delete(backupDestinations).where(eq(backupDestinations.name, 'NAS assente'));
      }
    },
    300_000,
  );

  it('manages NAS destinations: password encrypted and never returned, strict fields, audited', async () => {
    const admin = await loginAdmin(fx.t);
    const base = {
      kind: 'smb',
      name: 'NAS prova API',
      enabled: false, // never copies here: the backup test above shares this database
      host: smbTestTarget.host,
      share: 'backups',
      path: 'spuntino-api',
      domain: '',
      username: 'spuntino',
      password: 'segreta-nas-api',
    };
    // Leftovers of an interrupted run on this shared database.
    await fx.t.db.delete(backupDestinations).where(inArray(backupDestinations.name, [base.name, 'NAS rinominato']));
    expect((await admin.agent.post('/api/admin/backups/destinations', base)).body.error?.code).toBe(
      'auth.reauth_required',
    );
    await elevate(admin.agent, admin.password, admin.secret);

    const bad = await admin.agent.post('/api/admin/backups/destinations', {
      ...base,
      share: 'a/b',
      path: 'x; !curl evil',
      password: 'riga\naltro',
    });
    expect(bad.status).toBe(400);
    expect(bad.body.error?.fields).toMatchObject({
      share: 'admin.errors.smb_share',
      path: 'admin.errors.smb_path',
      password: 'admin.errors.smb_password',
    });
    const noPassword = await admin.agent.post('/api/admin/backups/destinations', { ...base, password: null });
    expect(noPassword.body.error?.fields).toEqual({ password: 'admin.errors.smb_password' });

    const created = await admin.agent.post<BackupDestinationDto>('/api/admin/backups/destinations', base);
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ name: base.name, passwordSet: true, enabled: false });
    expect(JSON.stringify(created.body)).not.toContain(base.password);
    const id = created.body.id;
    const overview = await admin.agent.get<BackupOverview>('/api/admin/backups');
    expect(overview.body.destinations.map((d) => d.id)).toContain(id);
    expect(JSON.stringify(overview.body)).not.toContain(base.password);
    const [row] = await fx.t.db.select().from(backupDestinations).where(eq(backupDestinations.id, id));
    expect(row!.smbPasswordEnc!.includes(Buffer.from(base.password))).toBe(false);
    const entry = await lastAudit('backup.destination_created', admin.id);
    expect(entry).toMatchObject({ targetId: id });
    expect(JSON.stringify(entry?.metadata)).not.toContain(base.password);

    expect((await admin.agent.post('/api/admin/backups/destinations', base)).body.error?.fields).toEqual({
      name: 'admin.errors.smb_name_taken',
    });
    // The stored password is never sent to another server without typing it again.
    const moved = await admin.agent.put(`/api/admin/backups/destinations/${id}`, {
      ...base,
      host: 'altro-nas.local',
      password: null,
    });
    expect(moved.body.error?.fields).toEqual({ password: 'admin.errors.smb_password_again' });
    const renamed = await admin.agent.put<BackupDestinationDto>(`/api/admin/backups/destinations/${id}`, {
      ...base,
      name: 'NAS rinominato',
      password: null,
    });
    expect(renamed.status).toBe(200);
    expect(renamed.body).toMatchObject({ name: 'NAS rinominato', passwordSet: true });

    if (smbAvailable()) {
      // Real Samba: the stored password is wrong for it, so the test reports the login failure.
      const tested = await admin.agent.post('/api/admin/backups/destinations/test', {
        ...base,
        destinationId: id,
        password: null,
      });
      expect(tested.body).toEqual({ ok: false, errorCode: 'smb_auth' });
      const good = await admin.agent.post('/api/admin/backups/destinations/test', {
        ...base,
        password: smbTestTarget.password,
      });
      expect(good.body).toEqual({ ok: true, errorCode: null });
      const tests = (await fx.t.db.select().from(auditLog).where(eq(auditLog.action, 'backup.destination_tested')))
        .filter((e) => e.actorId === admin.id)
        .map((e) => e.metadata);
      expect(tests).toEqual(
        expect.arrayContaining([
          { ok: true, kind: 'smb', host: base.host, share: base.share },
          { ok: false, error: 'smb_auth', kind: 'smb', host: base.host, share: base.share },
        ]),
      );
      expect(JSON.stringify(tests)).not.toContain(smbTestTarget.password);
    }

    expect((await admin.agent.send('DELETE', `/api/admin/backups/destinations/${id}`)).status).toBe(204);
    expect((await admin.agent.send('DELETE', `/api/admin/backups/destinations/${id}`)).status).toBe(404);
    expect(await lastAudit('backup.destination_deleted', admin.id)).toMatchObject({ targetId: id });
  }, 60_000);
});
