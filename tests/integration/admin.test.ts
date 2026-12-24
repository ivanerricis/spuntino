import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AdminSummary, AdminUserDto, AdminUserList, AuditPage, TemporaryPasswordResponse } from '@shared/admin';
import { auditLog, categories, places, users } from '../../src/server/db/schema';
import { purgeDeletedUsers } from '../../src/server/maintenance';
import { createUser, DAY, getUser, STRONG_PASSWORD, uniqueName } from './helpers/auth';
import { createPlace, elevate, loginAdmin, loginUser, seededSub, setupApi, type ApiFixture } from './helpers/api';
import { testDatabaseUrl } from './helpers/db';

const UUID = '00000000-0000-7000-8000-000000000000';

describe.skipIf(!testDatabaseUrl)('admin area', { timeout: 30_000 }, () => {
  let fx: ApiFixture;
  let pizzeria: string;
  beforeAll(async () => {
    fx = await setupApi();
    pizzeria = await seededSub(fx.t, 'pizzeria');
  }, 60_000);
  afterAll(async () => fx?.close());

  /** Newest audit entry for an action about a user (actor or target): the test database is shared by many runs. */
  const lastAudit = async (action: string, userId: string) =>
    (await fx.t.db.select().from(auditLog).where(eq(auditLog.action, action)))
      .filter((e) => e.targetId === userId || e.actorId === userId)
      .sort((a, b) => +b.at - +a.at)[0];

  describe('RBAC: a plain user gets 403 everywhere', () => {
    const routes: [string, string, unknown?][] = [
      ['GET', '/api/admin/users'],
      ['GET', `/api/admin/users/${UUID}`],
      ['POST', '/api/admin/users', { username: 'nuovo', role: 'user' }],
      ['PATCH', `/api/admin/users/${UUID}`, { status: 'disabled' }],
      ['POST', `/api/admin/users/${UUID}/reset-password`],
      ['POST', `/api/admin/users/${UUID}/reset-2fa`, { reason: 'telefono perso' }],
      ['POST', `/api/admin/users/${UUID}/delete`],
      ['POST', `/api/admin/users/${UUID}/cancel-deletion`],
      ['GET', `/api/admin/users/${UUID}/places`],
      ['GET', '/api/admin/audit'],
      ['GET', '/api/admin/settings/maps'],
      ['PUT', '/api/admin/settings/maps', {}],
      ['GET', '/api/admin/summary'],
    ];
    it.each(routes)('%s %s', async (method, url, body) => {
      const { agent, password } = await loginUser(fx.t);
      await elevate(agent, password);
      const res = await agent.send(method, url, body);
      expect(res.status).toBe(403);
      expect(res.body.error?.code).toBe('auth.forbidden');
    });
    it('anonymous gets 401', async () => {
      expect((await fx.t.agent().get('/api/admin/users')).status).toBe(401);
    });
  });

  it('changes need a fresh re-authentication, reading does not', async () => {
    const admin = await loginAdmin(fx.t);
    expect((await admin.agent.get('/api/admin/users')).status).toBe(200);
    const res = await admin.agent.post('/api/admin/users', { username: uniqueName(), role: 'user' });
    expect(res.status).toBe(403);
    expect(res.body.error?.code).toBe('auth.reauth_required');
  });

  it('creates a user with a one-time temporary password that works only once changed', async () => {
    const admin = await loginAdmin(fx.t);
    await elevate(admin.agent, admin.password, admin.secret);
    const username = uniqueName();
    const res = await admin.agent.post<TemporaryPasswordResponse>('/api/admin/users', { username, role: 'user' });
    expect(res.status).toBe(201);
    expect(res.body.user).toMatchObject({ username, role: 'user', status: 'active', mustChangePassword: true });
    expect(res.body.temporaryPassword).toMatch(/^[a-z0-9]{5}(-[a-z0-9]{5}){3}$/);
    // Never stored in clear, never in the audit log.
    const row = await getUser(fx.t.db, res.body.user.id);
    expect(row.passwordHash).not.toContain(res.body.temporaryPassword);
    const entry = await lastAudit('user.create', admin.id);
    expect(JSON.stringify(entry)).not.toContain(res.body.temporaryPassword);
    expect(entry).toMatchObject({ actorId: admin.id, targetId: res.body.user.id });
    // The new user can sign in and is asked to change the password.
    const login = await fx.t.agent().login(username, res.body.temporaryPassword);
    expect(login.body.step).toBe('change_password');
    // Same name again: 409 on the field.
    const dup = await admin.agent.post('/api/admin/users', { username, role: 'user' });
    expect(dup.status).toBe(409);
    expect(dup.body.error?.fields).toEqual({ username: 'admin.errors.username_taken' });
  });

  it('a new admin must set up 2FA at first login', async () => {
    const admin = await loginAdmin(fx.t);
    await elevate(admin.agent, admin.password, admin.secret);
    const res = await admin.agent.post<TemporaryPasswordResponse>('/api/admin/users', {
      username: uniqueName(),
      role: 'admin',
    });
    expect((await getUser(fx.t.db, res.body.user.id)).mustSetup2fa).toBe(true);
  });

  it('lists and filters users with their place count', async () => {
    const admin = await loginAdmin(fx.t);
    const u = await loginUser(fx.t);
    await createPlace(u.agent, pizzeria);
    const all = await admin.agent.get<AdminUserList>(`/api/admin/users?q=${u.username}`);
    expect(all.body.items).toHaveLength(1);
    expect(all.body.items[0]).toMatchObject({ username: u.username, places: 1, has2fa: false, isSelf: false });
    const self = await admin.agent.get<AdminUserList>(`/api/admin/users?q=${admin.username}`);
    expect(self.body.items[0]).toMatchObject({ isSelf: true, has2fa: true });
    expect(JSON.stringify(all.body)).not.toMatch(/passwordHash|password_hash|\$argon2/);
  });

  it('filters users by status and the activity log by result', async () => {
    const admin = await loginAdmin(fx.t);
    const u = await createUser(fx.t.db, { status: 'disabled' });
    const names = async (status: string) =>
      (await admin.agent.get<AdminUserList>(`/api/admin/users?q=${u.username}&status=${status}`)).body.items.map(
        (i) => i.username,
      );
    expect(await names('disabled')).toEqual([u.username]);
    expect(await names('active')).toEqual([]);
    const denied = await admin.agent.get<AuditPage>('/api/admin/audit?result=denied');
    expect(denied.status).toBe(200);
    expect(denied.body.items.every((e) => e.result === 'denied')).toBe(true);
  });

  it('two accounts created at once with the same email: one is refused, never a server error', async () => {
    const admin = await loginAdmin(fx.t);
    await elevate(admin.agent, admin.password, admin.secret);
    const email = `${uniqueName()}@example.test`;
    const create = () => admin.agent.post('/api/admin/users', { username: uniqueName(), email, role: 'user' });
    const both = await Promise.all([create(), create()]);
    expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(both.find((r) => r.status === 409)!.body.error?.fields).toHaveProperty('email');
  });

  it('an account waiting for deletion: asking again changes nothing, and it cannot be edited', async () => {
    const admin = await loginAdmin(fx.t);
    await elevate(admin.agent, admin.password, admin.secret);
    const u = await createUser(fx.t.db);
    const cancel = () => admin.agent.post<AdminUserDto>(`/api/admin/users/${u.id}/cancel-deletion`);
    expect((await cancel()).body.status).toBe('active');
    const first = await admin.agent.post<AdminUserDto>(`/api/admin/users/${u.id}/delete`);
    fx.t.clock.advance(60_000);
    const again = await admin.agent.post<AdminUserDto>(`/api/admin/users/${u.id}/delete`);
    expect(again.body.purgeAfter).toBe(first.body.purgeAfter);
    expect((await admin.agent.patch(`/api/admin/users/${u.id}`, { status: 'disabled' })).status).toBe(409);
    expect((await cancel()).body.status).toBe('active');
  });

  it('disables and re-enables a user, closing their sessions', async () => {
    const admin = await loginAdmin(fx.t);
    await elevate(admin.agent, admin.password, admin.secret);
    const u = await loginUser(fx.t);
    const off = await admin.agent.patch<AdminUserDto>(`/api/admin/users/${u.id}`, { status: 'disabled' });
    expect(off.body.status).toBe('disabled');
    expect((await u.agent.get('/api/auth/me')).status).toBe(401);
    expect((await fx.t.agent().login(u.username)).status).toBe(401);
    expect(await lastAudit('user.disabled', u.id)).toMatchObject({ targetId: u.id });
    const on = await admin.agent.patch<AdminUserDto>(`/api/admin/users/${u.id}`, { status: 'active' });
    expect(on.body.status).toBe('active');
    expect((await fx.t.agent().login(u.username)).body.step).toBe('done');
  });

  it('changes the role; an admin cannot act on themselves', async () => {
    const admin = await loginAdmin(fx.t);
    await elevate(admin.agent, admin.password, admin.secret);
    const u = await createUser(fx.t.db);
    const res = await admin.agent.patch<AdminUserDto>(`/api/admin/users/${u.id}`, { role: 'admin' });
    expect(res.body.role).toBe('admin');
    expect((await getUser(fx.t.db, u.id)).mustSetup2fa).toBe(true);
    expect(await lastAudit('user.role_changed', u.id)).toMatchObject({ metadata: { from: 'user', to: 'admin' } });
    for (const [method, url, body] of [
      ['PATCH', `/api/admin/users/${admin.id}`, { role: 'user' }],
      ['PATCH', `/api/admin/users/${admin.id}`, { status: 'disabled' }],
      ['POST', `/api/admin/users/${admin.id}/delete`, undefined],
      // PostgreSQL would find the same account with the id in capitals.
      ['PATCH', `/api/admin/users/${admin.id.toUpperCase()}`, { status: 'disabled' }],
      ['POST', `/api/admin/users/${admin.id.toUpperCase()}/delete`, undefined],
      ['POST', `/api/admin/users/${admin.id}/reset-password`, undefined],
      ['POST', `/api/admin/users/${admin.id}/reset-2fa`, { reason: 'prova prova' }],
    ] as const) {
      const r = await admin.agent.send(method, url, body);
      expect(r.status, url).toBe(409);
      expect(r.body.error?.code).toBe('self_action');
    }
    expect((await admin.agent.patch(`/api/admin/users/${UUID}`, { status: 'disabled' })).status).toBe(404);
    expect((await admin.agent.patch(`/api/admin/users/x`, { status: 'disabled' })).status).toBe(404);
  });

  it('resets the password: old one stops working, sessions closed', async () => {
    const admin = await loginAdmin(fx.t);
    await elevate(admin.agent, admin.password, admin.secret);
    const u = await loginUser(fx.t);
    const res = await admin.agent.post<TemporaryPasswordResponse>(`/api/admin/users/${u.id}/reset-password`);
    expect(res.status).toBe(200);
    expect((await u.agent.get('/api/auth/me')).status).toBe(401);
    expect((await fx.t.agent().login(u.username, STRONG_PASSWORD)).status).toBe(401);
    expect((await fx.t.agent().login(u.username, res.body.temporaryPassword)).body.step).toBe('change_password');
    expect(await lastAudit('auth.password_reset', u.id)).toMatchObject({ targetId: u.id, metadata: { via: 'admin' } });
  });

  it('resets 2FA with a mandatory reason', async () => {
    const admin = await loginAdmin(fx.t);
    await elevate(admin.agent, admin.password, admin.secret);
    const other = await loginAdmin(fx.t);
    const short = await admin.agent.post(`/api/admin/users/${other.id}/reset-2fa`, { reason: 'no' });
    expect(short.status).toBe(400);
    expect(short.body.error?.fields).toHaveProperty('reason');
    const res = await admin.agent.post<AdminUserDto>(`/api/admin/users/${other.id}/reset-2fa`, {
      reason: 'telefono perso',
    });
    expect(res.body.has2fa).toBe(false);
    expect((await getUser(fx.t.db, other.id)).mustSetup2fa).toBe(true);
    expect((await other.agent.get('/api/auth/me')).status).toBe(401);
    expect(await lastAudit('user.2fa_reset', other.id)).toMatchObject({
      targetId: other.id,
      metadata: { reason: 'telefono perso' },
    });
  });

  it('deletion: disabled now, cancellable, purged after 30 days with files', async () => {
    const admin = await loginAdmin(fx.t);
    await elevate(admin.agent, admin.password, admin.secret);
    const u = await loginUser(fx.t);
    const personal = await u.agent.post<{ id: string }>('/api/categories/personal', {
      name: 'Mia',
      parentId: await seededSub(fx.t, 'cibo'),
      icon: 'Star',
    });
    await createPlace(u.agent, personal.body.id);
    await createPlace(u.agent, pizzeria);

    const del = await admin.agent.post<AdminUserDto>(`/api/admin/users/${u.id}/delete`);
    expect(del.body.status).toBe('pending_deletion');
    expect(del.body.purgeAfter).toBe(new Date(fx.t.clock.now().getTime() + 30 * DAY).toISOString());
    expect((await u.agent.get('/api/auth/me')).status).toBe(401);
    const back = await admin.agent.post<AdminUserDto>(`/api/admin/users/${u.id}/cancel-deletion`);
    expect(back.body).toMatchObject({ status: 'active', purgeAfter: null });

    // A disabled account goes back to disabled.
    await admin.agent.patch(`/api/admin/users/${u.id}`, { status: 'disabled' });
    await admin.agent.post(`/api/admin/users/${u.id}/delete`);
    const still = await admin.agent.post<AdminUserDto>(`/api/admin/users/${u.id}/cancel-deletion`);
    expect(still.body).toMatchObject({ status: 'disabled', purgeAfter: null });
    expect((await fx.t.agent().login(u.username)).status).toBe(401);

    await admin.agent.post(`/api/admin/users/${u.id}/delete`);
    // Only the account purge: the whole maintenance run would also expire other test files' sessions.
    await purgeDeletedUsers(fx.t.db, fx.uploadsDir, new Date(fx.t.clock.now().getTime() + 29 * DAY));
    expect(await fx.t.db.select().from(users).where(eq(users.id, u.id))).toHaveLength(1);
    const purged = await purgeDeletedUsers(fx.t.db, fx.uploadsDir, new Date(fx.t.clock.now().getTime() + 31 * DAY));
    expect(purged).toBeGreaterThanOrEqual(1);
    expect(await fx.t.db.select().from(users).where(eq(users.id, u.id))).toHaveLength(0);
    expect(await fx.t.db.select().from(places).where(eq(places.userId, u.id))).toHaveLength(0);
    expect(await fx.t.db.select().from(categories).where(eq(categories.ownerId, u.id))).toHaveLength(0);
    expect(await lastAudit('user.purged', u.id)).toMatchObject({ targetId: u.id, actorId: null });
  });

  it('read-only view of a user places is audited', async () => {
    const admin = await loginAdmin(fx.t);
    const u = await loginUser(fx.t);
    await createPlace(u.agent, pizzeria, { name: 'Da Mario', review: 'Buona' });
    const res = await admin.agent.get<{ items: { name: string; categoryKey: string | null }[] }>(
      `/api/admin/users/${u.id}/places`,
    );
    expect(res.body.items).toEqual([expect.objectContaining({ name: 'Da Mario', categoryKey: expect.any(String) })]);
    expect(await lastAudit('places.admin_view', u.id)).toMatchObject({ actorId: admin.id, targetId: u.id });
  });

  it('audit log: newest first, filters and cursor', async () => {
    const admin = await loginAdmin(fx.t);
    const u = await loginUser(fx.t);
    const page = await admin.agent.get<AuditPage>(`/api/admin/audit?user=${u.username}`);
    expect(page.status).toBe(200);
    expect(page.body.items.length).toBeGreaterThan(0);
    expect(page.body.items.every((e) => e.actor?.id === u.id || e.targetId === u.id)).toBe(true);
    const auth = await admin.agent.get<AuditPage>('/api/admin/audit?action=auth.');
    expect(auth.body.items.every((e) => e.action.startsWith('auth.'))).toBe(true);
    const times = auth.body.items.map((e) => e.at);
    expect([...times].sort().reverse()).toEqual(times);
    if (auth.body.nextCursor) {
      const next = await admin.agent.get<AuditPage>(`/api/admin/audit?action=auth.&before=${auth.body.nextCursor}`);
      expect(next.body.items[0]?.id).not.toBe(auth.body.items[0]?.id);
    }
    expect((await admin.agent.get('/api/admin/audit?before=nonsense')).status).toBe(400);
    expect((await admin.agent.get<AuditPage>('/api/admin/audit?user=nessuno-cosi')).body.items).toEqual([]);
  });

  it('answers 404 or 400, never 500, to values PostgreSQL would refuse', async () => {
    const admin = await loginAdmin(fx.t);
    const u = await loginUser(fx.t);
    await elevate(admin.agent, admin.password, admin.secret);
    const dashes = '-'.repeat(36);
    expect((await admin.agent.get(`/api/admin/users/${dashes}`)).status).toBe(404);
    for (const cursor of [
      `2026-01-01T00:00:00.000Z_${dashes}`,
      `+275760-09-13T00:00:00.000Z_${UUID}`,
      `0000-01-01T00:00:00.000Z_${UUID}`,
      `2026-13-01T00:00:00.000Z_${UUID}`,
    ]) {
      const res = await admin.agent.get(`/api/admin/audit?before=${encodeURIComponent(cursor)}`);
      expect(res.status, cursor).toBe(400);
    }
    expect((await admin.agent.get('/api/admin/users?q=a%00')).status).toBe(400);
    for (const reason of ['telefono\u0000perso', 'telefono \ud800 perso']) {
      const res = await admin.agent.post(`/api/admin/users/${u.id}/reset-2fa`, { reason });
      expect(res.status).toBe(400);
      expect(res.body.error?.fields).toEqual({ reason: 'auth.errors.invalid' });
    }
    expect(await lastAudit('user.2fa_reset', u.id)).toBeUndefined();

    const place = (over: Record<string, unknown>) =>
      u.agent.post('/api/places', { name: 'Da Gino', categoryId: pizzeria, status: 'to_visit', ...over });
    expect((await place({ notes: 'a\u0000b' })).status).toBe(400);
    const visited = { status: 'visited', firstVisit: { rating: 4, visitedOn: '0000-01-01' } };
    expect((await place(visited)).status).toBe(400);
    // Valid, though longer than the column once normalized.
    expect((await place({ name: '…'.repeat(120) })).status).toBe(201);
  });

  it('maps settings: validated, audited, and the CSP follows the tile server', async () => {
    const admin = await loginAdmin(fx.t);
    await elevate(admin.agent, admin.password, admin.secret);
    const current = await admin.agent.get('/api/admin/settings/maps');
    expect(current.body).toHaveProperty('tileUrl');
    const bad = await admin.agent.put('/api/admin/settings/maps', {
      ...current.body,
      tileUrl: 'http://tiles.example.org/{z}/{x}/{y}.png',
    });
    expect(bad.status).toBe(400);
    const noPlaceholders = await admin.agent.put('/api/admin/settings/maps', {
      ...current.body,
      tileUrl: 'https://tiles.example.org/tile.png',
    });
    expect(noPlaceholders.body.error?.fields).toEqual({ tileUrl: 'admin.errors.tile_placeholders' });
    // Accepted as an address, but nothing the page's security policy could allow.
    const oddHost = await admin.agent.put('/api/admin/settings/maps', {
      ...current.body,
      tileUrl: 'https://tiles_a.example.org/{z}/{x}/{y}.png',
    });
    expect(oddHost.body.error?.fields).toEqual({ tileUrl: 'admin.errors.https_required' });
    // A field no other test file changes: maps.test.ts toggles geocodingEnabled on the same database, in parallel.
    const attribution = `© Test ${Date.now()}`;
    const ok = await admin.agent.put<{ attribution: string }>('/api/admin/settings/maps', {
      ...current.body,
      attribution,
    });
    expect(ok.body.attribution).toBe(attribution);
    expect(await lastAudit('maps.configured', admin.id)).toMatchObject({ metadata: { changed: ['attribution'] } });
    await admin.agent.put('/api/admin/settings/maps', current.body);
  });

  it('summary counts', async () => {
    const admin = await loginAdmin(fx.t);
    const before = (await admin.agent.get<AdminSummary>('/api/admin/summary')).body.photos.bytes;
    await mkdir(path.join(fx.uploadsDir, 'places', 'summary'), { recursive: true });
    await writeFile(path.join(fx.uploadsDir, 'places', 'summary', 'photo.webp'), Buffer.alloc(1234));
    const res = await admin.agent.get<AdminSummary>('/api/admin/summary');
    expect(res.status).toBe(200);
    expect(res.body.photos.bytes).toBe(before + 1234);
    expect(res.body.users.active).toBeGreaterThan(0);
    expect(res.body.users.admins).toBeGreaterThan(0);
    expect(typeof res.body.failedLogins24h).toBe('number');
  });
});

describe.skipIf(!testDatabaseUrl)('own account: export and deletion', { timeout: 30_000 }, () => {
  let fx: ApiFixture;
  let pizzeria: string;
  beforeAll(async () => {
    fx = await setupApi();
    pizzeria = await seededSub(fx.t, 'pizzeria');
  }, 60_000);
  afterAll(async () => fx?.close());

  it('exports my data as a JSON download, without secrets', async () => {
    const u = await loginUser(fx.t);
    await createPlace(u.agent, pizzeria, { name: 'Da Gino', status: 'visited', rating: 4, review: 'Ottima' });
    const other = await loginUser(fx.t);
    await createPlace(other.agent, pizzeria, { name: 'Non mio' });
    const res = await u.agent.get<Record<string, unknown>>('/api/profile/export');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-disposition')).toMatch(/attachment; filename="spuntino-.+\.json"/);
    expect(res.body).toMatchObject({ format: 'spuntino-export', account: { username: u.username } });
    const text = JSON.stringify(res.body);
    expect(text).toContain('Da Gino');
    expect(text).not.toContain('Non mio');
    expect(text).not.toMatch(/argon2|password|secret|token/i);
  });

  it('deletes my account after re-auth and typed confirmation', async () => {
    const u = await loginUser(fx.t);
    expect((await u.agent.post('/api/profile/delete-account', { username: u.username })).body.error?.code).toBe(
      'auth.reauth_required',
    );
    await elevate(u.agent, u.password);
    const wrong = await u.agent.post('/api/profile/delete-account', { username: 'altro' });
    expect(wrong.body.error?.fields).toEqual({ username: 'admin.errors.confirm_username' });
    const ok = await u.agent.post<{ purgeAfter: string }>('/api/profile/delete-account', { username: u.username });
    expect(ok.headers.get('clear-site-data')).toBe('"cache"');
    expect(ok.status).toBe(200);
    expect(ok.body.purgeAfter).toBe(new Date(fx.t.clock.now().getTime() + 30 * DAY).toISOString());
    expect((await u.agent.get('/api/auth/me')).status).toBe(401);
    expect((await getUser(fx.t.db, u.id)).status).toBe('pending_deletion');
    expect((await fx.t.agent().login(u.username)).status).toBe(401);
  });
});
