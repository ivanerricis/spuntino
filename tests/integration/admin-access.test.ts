import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BackupService } from '../../src/server/backup/service';
import type { OvertureService } from '../../src/server/overture/service';
import type { UpdateService } from '../../src/server/updater';
import { makeTestApp, type Agent, type TestApp } from './helpers/auth';
import { elevate, loginAdmin, loginUser } from './helpers/api';
import { setupAuthDatabase, testDatabaseUrl } from './helpers/db';

const ID = '00000000-0000-4000-8000-000000000000';

/**
 * Who may call each route of the admin area. "read": any admin; "confirm": an admin who has just typed the password
 * again. A new route must be added here: the last test compares the list with the routes the app really has.
 */
const ROUTES: Record<string, 'read' | 'confirm'> = {
  'GET /api/admin/users': 'read',
  'GET /api/admin/users/:id': 'read',
  'POST /api/admin/users': 'confirm',
  'PATCH /api/admin/users/:id': 'confirm',
  'POST /api/admin/users/:id/reset-password': 'confirm',
  'POST /api/admin/users/:id/reset-2fa': 'confirm',
  'POST /api/admin/users/:id/delete': 'confirm',
  'POST /api/admin/users/:id/cancel-deletion': 'confirm',
  'PUT /api/admin/users/:id/storage-limit': 'confirm',
  'GET /api/admin/users/:id/places': 'read',
  'GET /api/admin/audit': 'read',
  'GET /api/admin/summary': 'read',
  'GET /api/admin/settings/maps': 'read',
  'PUT /api/admin/settings/maps': 'confirm',
  'GET /api/admin/settings/email': 'read',
  'PUT /api/admin/settings/email': 'confirm',
  'POST /api/admin/settings/email/test': 'confirm',
  'GET /api/admin/backups': 'read',
  'PUT /api/admin/backups/settings': 'confirm',
  'POST /api/admin/backups/run': 'confirm',
  'POST /api/admin/backups/:id/download': 'confirm',
  'GET /api/admin/backups/:id/file': 'confirm',
  'POST /api/admin/backups/:id/restore': 'confirm',
  'POST /api/admin/backups/:id/copies': 'confirm',
  'POST /api/admin/backups/:id/restore-test': 'confirm',
  'POST /api/admin/backups/destinations': 'confirm',
  'PUT /api/admin/backups/destinations/:id': 'confirm',
  'DELETE /api/admin/backups/destinations/:id': 'confirm',
  'POST /api/admin/backups/destinations/test': 'confirm',
  'GET /api/admin/updates': 'read',
  'POST /api/admin/updates/check': 'read',
  'POST /api/admin/updates/run': 'confirm',
  'PUT /api/admin/updates/settings': 'confirm',
  'GET /api/admin/overture': 'read',
  'PUT /api/admin/overture/regions': 'confirm',
  'POST /api/admin/overture/refresh': 'confirm',
  // Common categories: every admin, without typing the password again.
  'GET /api/admin/categories': 'read',
  'POST /api/admin/categories': 'read',
  'PUT /api/admin/categories/order': 'read',
  'PATCH /api/admin/categories/:id': 'read',
  'POST /api/admin/categories/:id/move-places': 'read',
  'DELETE /api/admin/categories/:id': 'read',
};

/** Every method fails: a request that gets this far was let in, and nothing real starts. */
const failing = <T extends object>(known: Partial<T> = {}) =>
  new Proxy(known as T, {
    get: (target, key) => Reflect.get(target, key) ?? (() => Promise.reject(new Error('reached the service'))),
  });

describe.skipIf(!testDatabaseUrl)('admin area: who may call what', { timeout: 60_000 }, () => {
  let database: Awaited<ReturnType<typeof setupAuthDatabase>>;
  let t: TestApp;
  beforeAll(async () => {
    database = await setupAuthDatabase();
    t = makeTestApp(database.db, {
      backup: failing<BackupService>({ inMaintenance: () => false }),
      updater: failing<UpdateService>({ announced: () => Promise.resolve(false) }),
      overture: failing<OvertureService>({ syncInBackground: () => {} }),
    });
  }, 60_000);
  afterAll(async () => database?.close());

  const call = async (agent: Agent, route: string) => {
    const [method, path] = route.split(' ') as [string, string];
    const url = path.replace(':id', ID);
    // PATCH users reads the body before the permission, which depends on what changes.
    const body = route === 'PATCH /api/admin/users/:id' ? { status: 'disabled' } : {};
    const res = await agent.send(method, url, method === 'GET' ? undefined : body);
    return { status: res.status, code: res.body?.error?.code };
  };
  const refused = (r: { status: number; code: string | undefined }) =>
    r.status === 401 || r.code === 'auth.forbidden' || r.code === 'auth.reauth_required';

  it('refuses everything to who is not signed in and to who is not an admin', async () => {
    const { agent } = await loginUser(t);
    for (const route of Object.keys(ROUTES)) {
      expect(await call(t.agent(), route), route).toEqual({ status: 401, code: 'auth.unauthenticated' });
      expect(await call(agent, route), route).toEqual({ status: 403, code: 'auth.forbidden' });
    }
  });

  it('asks an admin for the password again only where something sensitive happens', async () => {
    const admin = await loginAdmin(t);
    // The two-factor setup leaves the session confirmed: let that expire.
    t.clock.advance(11 * 60_000);
    for (const [route, need] of Object.entries(ROUTES)) {
      const res = await call(admin.agent, route);
      if (need === 'confirm') expect(res, route).toEqual({ status: 403, code: 'auth.reauth_required' });
      else expect(refused(res), `${route}: ${JSON.stringify(res)}`).toBe(false);
    }
    await elevate(admin.agent, admin.password, admin.secret);
    for (const route of Object.keys(ROUTES)) {
      const res = await call(admin.agent, route);
      expect(refused(res), `${route}: ${JSON.stringify(res)}`).toBe(false);
    }
  });

  it('answers "busy, try again" when the database stops a query that took too long', async () => {
    const slow = makeTestApp(database.db, {
      overture: failing<OvertureService>({
        status: () => Promise.reject(Object.assign(new Error('canceling statement'), { code: '57014' })),
      }),
    });
    const { agent } = await loginAdmin(slow);
    const res = await agent.get('/api/admin/overture');
    expect([res.status, res.body.error?.code, res.body.error?.retryAfter]).toEqual([503, 'database_busy', 5]);
  });

  it('knows every route of the admin area', () => {
    const real = t.app.routes
      .filter((r) => r.path.startsWith('/api/admin') && r.method !== 'ALL')
      .map((r) => `${r.method} ${r.path}`);
    expect([...new Set(real)].sort()).toEqual(Object.keys(ROUTES).sort());
  });
});
