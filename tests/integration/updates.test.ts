import { access, mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UpdateOverview } from '@shared/updates';
import { auditLog, backupRuns, updateSettings } from '../../src/server/db/schema';
import { createLogger } from '../../src/server/logger';
import { startUpdateScheduler, UpdateService } from '../../src/server/updater';
import { UpdateChecker, type UpdateFetch } from '../../src/server/updates';
import { APP_VERSION } from '../../src/server/version';
import { HOUR, makeTestApp, MIN } from './helpers/auth';
import { elevate, loginAdmin, loginUser, setupApi, type ApiFixture } from './helpers/api';
import { testDatabaseUrl } from './helpers/db';

const exists = (p: string) =>
  access(p).then(
    () => true,
    () => false,
  );

describe.skipIf(!testDatabaseUrl)('update from the admin panel', { timeout: 30_000 }, () => {
  let fx: ApiFixture;
  let requestDir: string;
  let stateDir: string;
  beforeAll(async () => {
    requestDir = await mkdtemp(path.join(tmpdir(), 'spuntino-update-req-'));
    stateDir = await mkdtemp(path.join(tmpdir(), 'spuntino-update-state-'));
    fx = await setupApi({ env: { UPDATE_REQUEST_DIR: requestDir, UPDATE_STATE_DIR: stateDir } });
  }, 60_000);
  afterAll(async () => {
    await fx?.close();
    await rm(requestDir, { recursive: true, force: true });
    await rm(stateDir, { recursive: true, force: true });
  });
  // One settings row for the whole shared test database: every test starts from a clean state.
  beforeEach(async () => {
    // Past the 3 seconds an answer about a running update is remembered.
    fx.t.clock.advance(3_100);
    await fx.t.db.delete(updateSettings);
    for (const f of ['runner', 'status.json', 'last.log']) await rm(path.join(stateDir, f), { force: true });
    for (const f of ['request', 'request.expired']) {
      await rm(path.join(requestDir, f), { recursive: true, force: true });
    }
  });

  /** A request file as old as said, on the app's clock. */
  const leaveRequest = async (ageMs = 0) => {
    const file = path.join(requestDir, 'request');
    await writeFile(file, '');
    const at = new Date(fx.t.clock.now().getTime() - ageMs);
    await utimes(file, at, at);
  };

  const status = (s: Record<string, unknown>) => writeFile(path.join(stateDir, 'status.json'), JSON.stringify(s));
  const iso = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, 'Z');
  const audits = async (action: string) =>
    (await fx.t.db.select().from(auditLog).where(eq(auditLog.action, action))).sort((a, b) => +b.at - +a.at);

  it('is for admins only', async () => {
    const { agent, password } = await loginUser(fx.t);
    await elevate(agent, password);
    for (const [method, url] of [
      ['GET', '/api/admin/updates'],
      ['POST', '/api/admin/updates/check'],
      ['POST', '/api/admin/updates/run'],
      ['PUT', '/api/admin/updates/settings'],
    ] as const) {
      const res = await agent.send(method, url, method === 'PUT' ? {} : undefined);
      expect(res.status, `${method} ${url}`).toBe(403);
    }
  });

  it('without the root unit shows the command: starting asks for re-authentication, then says unavailable', async () => {
    const admin = await loginAdmin(fx.t);
    const view = await admin.agent.get<UpdateOverview>('/api/admin/updates');
    expect(view.status).toBe(200);
    expect(view.body).toMatchObject({
      currentVersion: APP_VERSION,
      runnerInstalled: false,
      checkEnabled: false,
      pending: false,
      status: null,
      settings: { enabled: false, frequency: 'weekly', timeLocal: '04:30', weekday: 7 },
      nextRunAt: null,
    });
    expect((await admin.agent.post('/api/admin/updates/run')).body.error?.code).toBe('auth.reauth_required');
    await elevate(admin.agent, admin.password, admin.secret);
    const res = await admin.agent.post('/api/admin/updates/run');
    expect(res.status).toBe(409);
    expect(res.body.error?.code).toBe('update_unavailable');
    expect(await exists(path.join(requestDir, 'request'))).toBe(false);
  });

  it('looks for a new release when asked, without re-authentication; a failure is an error', async () => {
    const off = await loginAdmin(fx.t);
    expect((await off.agent.post('/api/admin/updates/check')).status).toBe(404); // UPDATE_CHECK_REPO off

    let up = false;
    const fetch: UpdateFetch = async () => ({
      ok: up,
      status: up ? 200 : 500,
      text: async () => JSON.stringify({ tag_name: 'v99.0.0' }),
    });
    const checker = () =>
      new UpdateChecker({ repo: 'o/a', currentVersion: APP_VERSION, logger: createLogger('silent'), fetch });
    const withChecker = async () => {
      const t = makeTestApp(fx.t.db, {
        env: { UPDATE_REQUEST_DIR: requestDir, UPDATE_STATE_DIR: stateDir },
        updates: checker(),
      });
      return (await loginAdmin(t)).agent;
    };
    const failed = await (await withChecker()).post('/api/admin/updates/check');
    expect(failed.status).toBe(503);
    expect(failed.body.error?.code).toBe('update_check_failed');
    up = true;
    const found = await (await withChecker()).post<UpdateOverview>('/api/admin/updates/check');
    expect(found.status).toBe(200);
    expect(found.body.available?.version).toBe('99.0.0');
  });

  it('leaves an empty request for root, once, and audits who asked', async () => {
    await writeFile(path.join(stateDir, 'runner'), 'v1.2.0\n');
    const admin = await loginAdmin(fx.t);
    await elevate(admin.agent, admin.password, admin.secret);
    const res = await admin.agent.post<UpdateOverview>('/api/admin/updates/run');
    expect(res.status).toBe(202);
    expect(res.body).toMatchObject({ runnerInstalled: true, pending: true });
    expect(await exists(path.join(requestDir, 'request'))).toBe(true);
    const entry = (await audits('update.requested')).find((e) => e.actorId === admin.id);
    expect(entry).toMatchObject({ metadata: { trigger: 'manual' } });
    const again = await admin.agent.post('/api/admin/updates/run');
    expect(again.status).toBe(409);
    expect(again.body.error?.code).toBe('update_busy');
  });

  it('tells every client, on any API answer, while an update is asked for or running', async () => {
    await writeFile(path.join(stateDir, 'runner'), 'v1.2.0\n');
    const { agent } = await loginUser(fx.t);
    // The answer is kept for 3 seconds: move the clock past it between the steps.
    const header = async () => {
      fx.t.clock.advance(3_100);
      return (await agent.get('/api/version')).headers.get('X-App-Update');
    };
    expect(await header()).toBeNull();
    await leaveRequest();
    expect(await header()).toBe('running');
    await rm(path.join(requestDir, 'request'));
    await status({
      state: 'running',
      from: 'v1.1.0',
      to: '',
      startedAt: iso(fx.t.clock.now()),
      finishedAt: '',
      exitCode: null,
    });
    expect(await header()).toBe('running');
    await status({
      state: 'succeeded',
      from: 'v1.1.0',
      to: 'v1.2.0',
      startedAt: iso(fx.t.clock.now()),
      finishedAt: iso(fx.t.clock.now()),
      exitCode: 0,
    });
    expect(await header()).toBeNull();
  });

  it('refuses a new request while a run is in progress', async () => {
    const admin = await loginAdmin(fx.t);
    await elevate(admin.agent, admin.password, admin.secret);
    await writeFile(path.join(stateDir, 'runner'), 'v1.2.0\n');
    await status({
      state: 'running',
      from: 'v1.1.0',
      to: '',
      startedAt: iso(fx.t.clock.now()),
      finishedAt: '',
      exitCode: null,
    });
    expect((await admin.agent.post('/api/admin/updates/run')).body.error?.code).toBe('update_busy');
  });

  it('gives up on a request nobody picks up: says so and accepts a new one', async () => {
    await writeFile(path.join(stateDir, 'runner'), 'v1.2.0\n');
    const admin = await loginAdmin(fx.t);
    await elevate(admin.agent, admin.password, admin.secret);
    // Not taken within a minute: asked for, but it no longer stops anybody.
    await leaveRequest(2 * MIN);
    fx.t.clock.advance(3_100);
    expect((await admin.agent.get('/api/version')).headers.get('X-App-Update')).toBeNull();
    await leaveRequest(6 * MIN);
    fx.t.clock.advance(3_100);
    expect((await admin.agent.get('/api/version')).headers.get('X-App-Update')).toBeNull();
    const read = async () => (await admin.agent.get<UpdateOverview>('/api/admin/updates')).body;
    const after = await read();
    expect(after.pending).toBe(false);
    expect(after.notPickedUp).not.toBeNull();
    expect(await exists(path.join(requestDir, 'request'))).toBe(false);
    // A run started later (from the terminal or by the unit) makes it old news.
    await status({
      state: 'succeeded',
      from: 'v1.1.0',
      to: 'v1.2.0',
      startedAt: iso(fx.t.clock.now()),
      finishedAt: iso(fx.t.clock.now()),
      exitCode: 0,
    });
    expect((await read()).notPickedUp).toBeNull();
    await rm(path.join(stateDir, 'status.json'));

    await elevate(admin.agent, admin.password, admin.secret);
    const again = await admin.agent.post<UpdateOverview>('/api/admin/updates/run');
    expect(again.status).toBe(202);
    expect(again.body).toMatchObject({ pending: true, notPickedUp: null });
    expect(await exists(path.join(requestDir, 'request.expired'))).toBe(false);
  });

  it('keeps an old request while a run is going on, or when it cannot be set aside', async () => {
    const s = new UpdateService({
      db: fx.t.db,
      requestDir,
      stateDir,
      logger: createLogger('silent'),
      now: fx.t.clock.now,
    });
    await leaveRequest(6 * MIN);
    await status({
      state: 'running',
      from: 'v1.1.0',
      to: '',
      startedAt: iso(fx.t.clock.now()),
      finishedAt: '',
      exitCode: null,
    });
    expect(await s.pending()).toBe(true);
    await rm(path.join(stateDir, 'status.json'));
    // A folder in the way: the rename fails.
    await mkdir(path.join(requestDir, 'request.expired', 'x'), { recursive: true });
    expect(await s.pending()).toBe(true);
    await rm(path.join(requestDir, 'request.expired'), { recursive: true });
    // The scheduler alone sets it aside too.
    await s.tick();
    expect(await exists(path.join(requestDir, 'request'))).toBe(false);
  });

  it('reads the outcome root wrote: stale runs are interrupted, foreign content is ignored', async () => {
    const admin = await loginAdmin(fx.t);
    const read = async () => (await admin.agent.get<UpdateOverview>('/api/admin/updates')).body;
    await status({
      state: 'running',
      from: 'v1.1.0',
      to: '',
      startedAt: iso(new Date(fx.t.clock.now().getTime() - 2 * HOUR)),
      finishedAt: '',
      exitCode: null,
    });
    expect((await read()).status).toMatchObject({ state: 'interrupted', from: 'v1.1.0', to: null, finishedAt: null });
    await status({ state: 'hacked', from: '../../etc' });
    expect((await read()).status).toBeNull();
    await writeFile(path.join(stateDir, 'status.json'), 'not json');
    expect((await read()).status).toBeNull();
    await writeFile(path.join(stateDir, 'last.log'), '==> Spuntino v1.2.0 è attivo\n');
    expect((await read()).log).toContain('è attivo');
  });

  it('writes a finished run to the audit log once, on behalf of who asked', async () => {
    await writeFile(path.join(stateDir, 'runner'), 'v1.2.0\n');
    const admin = await loginAdmin(fx.t);
    await elevate(admin.agent, admin.password, admin.secret);
    await admin.agent.post('/api/admin/updates/run');
    const finished = iso(new Date(fx.t.clock.now().getTime() + 5 * MIN));
    await status({
      state: 'failed',
      from: 'v1.1.0',
      to: 'v1.1.0',
      startedAt: iso(fx.t.clock.now()),
      finishedAt: finished,
      exitCode: 1,
    });
    const mine = async () => (await audits('update.failed')).filter((e) => e.actorId === admin.id);
    const before = (await mine()).length;
    await admin.agent.get('/api/admin/updates');
    await admin.agent.get('/api/admin/updates');
    const after = await mine();
    expect(after.length).toBe(before + 1);
    expect(after[0]).toMatchObject({
      actorId: admin.id,
      result: 'error',
      metadata: { from: 'v1.1.0', to: 'v1.1.0', state: 'failed', exitCode: 1 },
    });
  });

  it('saves the schedule (validated, audited) and says when it runs next', async () => {
    const admin = await loginAdmin(fx.t);
    await elevate(admin.agent, admin.password, admin.secret);
    const bad = await admin.agent.put('/api/admin/updates/settings', {
      enabled: true,
      frequency: 'weekly',
      timeLocal: '25:00',
      weekday: null,
    });
    expect(bad.status).toBe(400);
    expect(bad.body.error?.fields).toMatchObject({
      timeLocal: 'admin.errors.backup_time',
      weekday: 'auth.errors.required',
    });
    const ok = await admin.agent.put<UpdateOverview>('/api/admin/updates/settings', {
      enabled: true,
      frequency: 'daily',
      timeLocal: '05:00',
      weekday: 3,
    });
    expect(ok.status).toBe(200);
    expect(ok.body.settings).toEqual({ enabled: true, frequency: 'daily', timeLocal: '05:00', weekday: null });
    // No release check in this app (UPDATE_CHECK_REPO off): no next run to announce.
    expect(ok.body.nextRunAt).toBeNull();
    const withCheck = await new UpdateService({
      db: fx.t.db,
      requestDir,
      stateDir,
      logger: createLogger('silent'),
      updates: { check: async () => {}, available: () => null } as unknown as UpdateChecker,
    }).overview();
    expect(new Date(withCheck.nextRunAt!).getHours()).toBe(5);
    const entry = (await audits('update.settings_changed')).find((e) => e.actorId === admin.id);
    expect((entry!.metadata as { changed: string[] }).changed).toEqual(
      expect.arrayContaining(['enabled', 'frequency', 'timeLocal']),
    );
  });

  describe('scheduled update', () => {
    let latest: string | null;
    let checks: number;
    let backupRunning: boolean;
    const checker = {
      check: async () => {
        checks++;
      },
      available: () => (latest ? { version: latest, url: 'https://example.test/r' } : null),
    } as unknown as UpdateChecker;
    const service = () =>
      new UpdateService({
        db: fx.t.db,
        requestDir,
        stateDir,
        logger: createLogger('silent'),
        updates: checker,
        now: fx.t.clock.now,
        busy: async () => backupRunning,
      });
    beforeEach(() => {
      latest = '9.9.9';
      checks = 0;
      backupRunning = false;
    });

    it('asks for the update at the slot, once, only when a newer release is out', async () => {
      await writeFile(path.join(stateDir, 'runner'), 'v1.2.0\n');
      const s = service();
      const now = fx.t.clock.now();
      const slot = new Date(now.getTime() + 10 * MIN);
      const hhmm = `${String(slot.getHours()).padStart(2, '0')}:${String(slot.getMinutes()).padStart(2, '0')}`;
      await s.saveSettings({ enabled: true, frequency: 'daily', timeLocal: hhmm, weekday: null });
      expect(await s.tick()).toBeNull(); // before the slot
      fx.t.clock.advance(11 * MIN);
      backupRunning = true;
      expect(await s.tick()).toBeNull(); // waits for the backup
      expect(checks).toBe(0);
      backupRunning = false;
      expect(await s.tick()).toBe('requested');
      expect(checks).toBe(1);
      expect(await exists(path.join(requestDir, 'request'))).toBe(true);
      const entry = (await audits('update.requested')).find((e) => +e.at === +fx.t.clock.now());
      expect(entry).toMatchObject({ actorId: null, metadata: { trigger: 'scheduled', version: '9.9.9' } });
      await rm(path.join(requestDir, 'request'));
      fx.t.clock.advance(MIN);
      expect(await s.tick()).toBeNull(); // same slot: handled
      expect(await exists(path.join(requestDir, 'request'))).toBe(false);
    });

    it('does nothing without a newer release, without the root unit or when disabled', async () => {
      const s = service();
      const slot = new Date(fx.t.clock.now().getTime() + 5 * MIN);
      const hhmm = `${String(slot.getHours()).padStart(2, '0')}:${String(slot.getMinutes()).padStart(2, '0')}`;
      await s.saveSettings({ enabled: true, frequency: 'daily', timeLocal: hhmm, weekday: null });
      fx.t.clock.advance(6 * MIN);
      expect(await s.tick()).toBeNull(); // no root unit
      await writeFile(path.join(stateDir, 'runner'), 'v1.2.0\n');
      latest = null;
      expect(await s.tick()).toBe('nothing_new');
      expect(await exists(path.join(requestDir, 'request'))).toBe(false);
      await s.saveSettings({ enabled: false, frequency: 'daily', timeLocal: hhmm, weekday: null });
      latest = '9.9.9';
      fx.t.clock.advance(1440 * MIN);
      expect(await s.tick()).toBeNull();
    });

    it('at the slot, a request already waiting for root is not doubled', async () => {
      await writeFile(path.join(stateDir, 'runner'), 'v1.2.0\n');
      const s = service();
      const slot = new Date(fx.t.clock.now().getTime() + 5 * MIN);
      const hhmm = `${String(slot.getHours()).padStart(2, '0')}:${String(slot.getMinutes()).padStart(2, '0')}`;
      await s.saveSettings({ enabled: true, frequency: 'daily', timeLocal: hhmm, weekday: null });
      fx.t.clock.advance(6 * MIN);
      await leaveRequest();
      expect(await s.tick()).toBeNull();
      expect(checks).toBe(1);
    });

    it('without an injected check, waits for a real running backup', async () => {
      const s = new UpdateService({ db: fx.t.db, requestDir, stateDir, logger: createLogger('silent') });
      const busy = () => (s as unknown as { busy: () => Promise<boolean> }).busy();
      const [run] = await fx.t.db
        .insert(backupRuns)
        .values({ trigger: 'manual', appVersion: '1.2.0', schemaVersion: '0007_update_settings' })
        .returning();
      try {
        expect(await busy()).toBe(true);
      } finally {
        await fx.t.db.delete(backupRuns).where(eq(backupRuns.id, run!.id));
      }
    });
  });

  it('while an update is asked for or running nobody can change anything, not even an admin', async () => {
    await writeFile(path.join(stateDir, 'runner'), 'v1.2.0\n');
    const user = await loginUser(fx.t);
    const admin = await loginAdmin(fx.t);
    await elevate(admin.agent, admin.password, admin.secret);
    const change = (agent: typeof user.agent) =>
      agent.send('PUT', '/api/profile', { displayName: 'Anna', firstName: '', lastName: '', homeCity: '' });
    expect((await change(user.agent)).status).toBe(200);
    // At once, without waiting for the few seconds the answer is remembered.
    expect((await admin.agent.send('POST', '/api/admin/updates/run')).status).toBe(202);
    for (const agent of [user.agent, admin.agent]) {
      const res = await change(agent);
      expect(res.status).toBe(503);
      expect((res.body as { error: { code: string } }).error.code).toBe('updating');
      expect(res.headers.get('X-App-Update')).toBe('running');
      expect(res.headers.get('Retry-After')).toBe('30');
    }
    // Reading and signing out still work; a second request says that one is going on.
    expect((await user.agent.get('/api/places')).status).toBe(200);
    expect((await admin.agent.send('POST', '/api/admin/updates/run')).status).toBe(409);
    expect((await user.agent.send('POST', '/api/auth/logout')).status).toBe(204);
    await rm(path.join(requestDir, 'request'), { force: true });
    fx.t.clock.advance(MIN);
    expect((await change(admin.agent)).status).toBe(200);
  });

  it('a run cut short by a restart of the server does not lock everybody out', async () => {
    let now = new Date('2026-12-27T10:00:00Z');
    const at = (s: string) => new Date(`2026-12-27T${s}Z`);
    const s = new UpdateService({
      db: fx.t.db,
      requestDir,
      stateDir,
      logger: createLogger('silent'),
      now: () => now,
    });
    const running = (startedAt: string) =>
      status({ state: 'running', from: 'v1.2.0', to: '', startedAt, finishedAt: '', exitCode: null });
    // Started before this process: the end of an update, for a few minutes.
    await running('2026-12-27T09:58:00Z');
    expect(await s.announced()).toBe(true);
    now = at('10:09:00');
    expect(await s.announced()).toBe(true);
    now = at('10:11:00');
    expect(await s.announced()).toBe(false);
    // Started by this process: until its end.
    await running('2026-12-27T10:12:00Z');
    now = at('10:40:00');
    expect(await s.announced()).toBe(true);
  });

  it('shows only the end of a very long log', async () => {
    await writeFile(path.join(stateDir, 'last.log'), `${'x'.repeat(40 * 1024)}FINE`);
    const s = new UpdateService({ db: fx.t.db, requestDir, stateDir, logger: createLogger('silent') });
    const log = await s.log();
    expect(log).toHaveLength(32 * 1024);
    expect(log!.endsWith('FINE')).toBe(true);
  });

  it('the scheduler ticks after the first delay, survives an error and stops', async () => {
    const tick = vi.fn().mockRejectedValueOnce(new Error('boom')).mockResolvedValue(null);
    const error = vi.fn();
    const stop = startUpdateScheduler(
      { tick } as unknown as UpdateService,
      { error },
      {
        firstDelayMs: 1,
        intervalMs: 5,
      },
    );
    await vi.waitFor(() => expect(tick.mock.calls.length).toBeGreaterThanOrEqual(2));
    expect(error).toHaveBeenCalledTimes(1);
    stop();
    const calls = tick.mock.calls.length;
    await new Promise((r) => setTimeout(r, 30));
    expect(tick.mock.calls.length).toBe(calls);
  });
});
