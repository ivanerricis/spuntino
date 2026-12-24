import { randomInt } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hash } from '@node-rs/argon2';
import { hashToken, loadSession, rotateSession } from '../../src/server/auth/sessions';
import { auditLog, authThrottle, sessions, users } from '../../src/server/db/schema';
import { DAY, MIN, STRONG_PASSWORD, createUser, getUser, makeTestApp, uniqueName, type TestApp } from './helpers/auth';
import { setupAuthDatabase, testDatabaseUrl } from './helpers/db';

describe.skipIf(!testDatabaseUrl)('auth: login, throttling, sessions', { timeout: 30_000 }, () => {
  let database: Awaited<ReturnType<typeof setupAuthDatabase>>;
  let t: TestApp;

  beforeAll(async () => {
    database = await setupAuthDatabase();
    t = makeTestApp(database.db);
  }, 60_000);
  afterAll(async () => {
    await database?.close();
  });

  it('logs in, sets the session cookie and answers /me', async () => {
    const u = await createUser(t.db);
    const a = t.agent();
    const res = await a.login(u.username);
    expect(res.status).toBe(200);
    expect(res.body.step).toBe('done');
    expect(res.body.me).toMatchObject({ username: u.username, role: 'user', twoFactorEnabled: false, step: 'done' });
    const me = await a.get('/api/auth/me');
    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({ id: u.id, show2faReminder: true, elevatedUntil: null });
    expect((await getUser(t.db, u.id)).lastLoginAt).not.toBeNull();
    const audit = await t.db.select().from(auditLog).where(eq(auditLog.actorId, u.id));
    expect(audit.some((r) => r.action === 'auth.login' && r.result === 'ok')).toBe(true);
    expect(JSON.stringify(audit)).not.toContain(u.password);
  });

  it('reminds about 2FA at most once every 7 days', async () => {
    const u = await createUser(t.db);
    const a = t.agent();
    await a.login(u.username);
    expect((await a.get('/api/auth/me')).body.show2faReminder).toBe(true);
    expect((await a.get('/api/auth/me')).body.show2faReminder).toBe(false);
    t.clock.advance(6 * DAY);
    expect((await a.get('/api/auth/me')).body.show2faReminder).toBe(false);
    t.clock.advance(2 * DAY);
    expect((await a.get('/api/auth/me')).body.show2faReminder).toBe(true);
  });

  it('answers the same way for wrong password, unknown user and disabled user', async () => {
    const u = await createUser(t.db);
    const disabled = await createUser(t.db, { status: 'disabled' });
    const replies = [
      await t.agent().login(u.username, 'not the password 123'),
      await t.agent().login(`nobody${u.username}`),
      await t.agent().login(disabled.username),
    ];
    for (const r of replies) {
      expect(r.status).toBe(401);
      expect(r.body.error?.code).toBe('auth.invalid_credentials');
      expect(r.body.error?.message).toBe(replies[0]!.body.error?.message);
      expect(r.setCookies).toHaveLength(0);
    }
  });

  it('validates the body and rejects unknown fields', async () => {
    const a = t.agent();
    const empty = await a.post('/api/auth/login', { identifier: '', password: 'x' });
    expect(empty.status).toBe(400);
    expect(empty.body.error).toMatchObject({ code: 'validation', fields: { identifier: 'auth.errors.required' } });
    expect((await a.post('/api/auth/login', { identifier: 'abc', password: 'x', extra: 1 })).status).toBe(400);
    expect((await a.send('POST', '/api/auth/login', undefined, { raw: '{not json' })).status).toBe(400);
  });

  it('locks after 5 failures in 10 minutes, even for the right password, then unlocks', async () => {
    const u = await createUser(t.db);
    const a = t.agent();
    for (let i = 0; i < 5; i++) expect((await a.login(u.username, 'wrong password 123')).status).toBe(401);
    const locked = await a.login(u.username, u.password);
    expect(locked.status).toBe(429);
    expect(locked.body.error?.code).toBe('auth.too_many_attempts');
    expect(Number(locked.headers.get('Retry-After'))).toBeGreaterThan(0);
    expect(locked.body.error?.retryAfter).toBe(Number(locked.headers.get('Retry-After')));
    // Another IP is also blocked: the username key locks.
    expect((await t.agent().login(u.username, u.password)).status).toBe(429);
    t.clock.advance(10 * MIN + 1000);
    expect((await a.login(u.username, u.password)).status).toBe(200);
    // One entry for the lock, none for the two refused requests.
    const audit = await t.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, 'auth.login_locked'), eq(auditLog.targetId, u.id)));
    expect(audit.map((r) => [r.actorId, r.targetType, r.metadata])).toEqual([[null, 'user', { scope: 'login' }]]);
  });

  it('writes no lock entry when the fifth attempt is the right password', async () => {
    const u = await createUser(t.db);
    const a = t.agent();
    for (let i = 0; i < 4; i++) await a.login(u.username, 'wrong password 123');
    expect((await a.login(u.username, u.password)).status).toBe(200);
    const audit = await t.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, 'auth.login_locked'), eq(auditLog.targetId, u.id)));
    expect(audit).toHaveLength(0);
  });

  it('caps the entries for names of nobody, never those of real accounts', async () => {
    const unknown = () => eq(authThrottle.key, 'audit:unknown-login');
    // A network of its own, so the rows of this test can be told apart.
    const ip = `172.${randomInt(16, 32)}.${randomInt(256)}.9`;
    const rows = () =>
      t.db
        .select()
        .from(auditLog)
        .where(eq(auditLog.ipPrefix, ip.replace(/9$/, '0/24')));
    await t.db.delete(authThrottle).where(unknown());
    // One entry left in the window (the limit is 50).
    await t.db.insert(authThrottle).values({ key: 'audit:unknown-login', failures: 49, windowStart: t.clock.now() });
    try {
      const a = t.agent({ ip });
      for (let i = 0; i < 4; i++) expect((await a.login(uniqueName('nobody'))).status).toBe(401);
      expect((await rows()).map((r) => r.action)).toEqual(['auth.login']);
      const u = await createUser(t.db);
      // The fifth failure of this network locks it: a real account, so both entries are written.
      await a.login(u.username, 'wrong password 123');
      expect((await rows()).filter((r) => r.targetId === u.id).map((r) => r.action)).toEqual([
        'auth.login',
        'auth.login_locked',
      ]);
      expect((await a.login(u.username)).status).toBe(429);
      expect(await rows()).toHaveLength(3);
    } finally {
      await t.db.delete(authThrottle).where(unknown());
    }
  });

  it('starts a new window after 10 minutes without reaching the limit', async () => {
    const u = await createUser(t.db);
    const a = t.agent();
    for (let i = 0; i < 4; i++) await a.login(u.username, 'wrong password 123');
    t.clock.advance(10 * MIN + 1000);
    for (let i = 0; i < 4; i++) await a.login(u.username, 'wrong password 123');
    expect((await a.login(u.username, u.password)).status).toBe(200);
  });

  it('a successful login resets the user key but not the IP key', async () => {
    const u = await createUser(t.db);
    const failing = t.agent();
    for (let i = 0; i < 4; i++) await failing.login(u.username, 'wrong password 123');
    expect((await t.agent().login(u.username, u.password)).status).toBe(200);
    // The user key restarted: four more failures from a third IP still allow the right password.
    const third = t.agent();
    for (let i = 0; i < 4; i++) await third.login(u.username, 'wrong password 123');
    expect((await third.login(u.username, u.password)).status).toBe(200);
    // The IP key of "failing" keeps its 4 failures: one more locks that IP for any user.
    await failing.login(u.username, 'wrong password 123');
    const other = await createUser(t.db);
    expect((await failing.login(other.username, other.password)).status).toBe(429);
  });

  it('rate-limits by IP prefix across different usernames', async () => {
    const a = t.agent({ ip: '198.51.100.20' });
    for (let i = 0; i < 5; i++) await a.login(`ghost${i}${Date.now()}`, 'wrong password 123');
    const neighbour = t.agent({ ip: '198.51.100.99' }); // same /24
    const u = await createUser(t.db);
    expect((await neighbour.login(u.username, u.password)).status).toBe(429);
    await t.db.delete(authThrottle).where(eq(authThrottle.key, 'login:ip:198.51.100.0/24'));
  });

  it('lets at most 5 of many simultaneous wrong passwords reach the check', async () => {
    const u = await createUser(t.db);
    const a = t.agent();
    const replies = await Promise.all(Array.from({ length: 25 }, () => a.login(u.username, 'wrong password 123')));
    const statuses = replies.map((r) => r.status);
    expect(statuses.filter((s) => s === 401)).toHaveLength(5);
    expect(statuses.filter((s) => s === 429)).toHaveLength(20);
    expect(replies.find((r) => r.status === 429)!.body.error?.retryAfter).toBe(600);
    // Refused requests neither count nor extend the lock.
    t.clock.advance(9 * MIN);
    expect((await a.login(u.username, u.password)).body.error?.retryAfter).toBe(60);
    t.clock.advance(MIN + 1000);
    expect((await a.login(u.username, u.password)).status).toBe(200);
  });

  it('does not lock an IP after correct logins, nor give back its failures', async () => {
    const a = t.agent();
    const u = await createUser(t.db);
    for (let i = 0; i < 6; i++) expect((await a.login(u.username)).status, `login ${i}`).toBe(200);
    // Four failures, then the right password as 5th attempt: the lock it set is taken back.
    for (let i = 0; i < 4; i++) await a.login(`ghost${i}${u.username}`, 'wrong password 123');
    expect((await a.login(u.username)).status).toBe(200);
    expect((await a.login(`ghost5${u.username}`, 'wrong password 123')).status).toBe(401);
    expect((await a.login(u.username)).status).toBe(429);
  });

  it('a locked account gives the IP its reservation back', async () => {
    const victim = await createUser(t.db);
    const u = await createUser(t.db);
    for (let i = 0; i < 5; i++) await t.agent().login(victim.username, 'wrong password 123');
    const a = t.agent();
    for (let i = 0; i < 6; i++) expect((await a.login(victim.username)).status).toBe(429);
    expect((await a.login(u.username)).status).toBe(200);
  });

  it('rehashes the password at login when the Argon2 parameters changed', async () => {
    const u = await createUser(t.db);
    const weak = await hash(u.password, { memoryCost: 8192, timeCost: 1, parallelism: 1 });
    await t.db.update(users).set({ passwordHash: weak }).where(eq(users.id, u.id));
    expect((await t.agent().login(u.username)).status).toBe(200);
    expect((await getUser(t.db, u.id)).passwordHash).toMatch(/m=19456,t=2,p=1/);
  });

  it('a password reset while a login is rehashing the old one wins', async () => {
    const u = await createUser(t.db);
    const weak = await hash(u.password, { memoryCost: 8192, timeCost: 1, parallelism: 1 });
    await t.db.update(users).set({ passwordHash: weak }).where(eq(users.id, u.id));
    const fresh = await hash('una nuova password lunga', { memoryCost: 19456, timeCost: 2, parallelism: 1 });
    let login!: ReturnType<ReturnType<TestApp['agent']>['login']>;
    await t.db.transaction(async (tx) => {
      await tx.update(users).set({ passwordHash: fresh }).where(eq(users.id, u.id));
      // The login still sees the old hash, accepts the password, then has to wait for this row.
      login = t.agent().login(u.username);
      await expect
        .poll(
          async () => {
            const rows = await t.db.execute(
              sql`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock' and query ilike 'update "users" set "password_hash"%'`,
            );
            return (rows as unknown as unknown[]).length;
          },
          { timeout: 10_000 },
        )
        .toBe(1);
    });
    expect((await login).status).toBe(401);
    expect((await getUser(t.db, u.id)).passwordHash).toBe(fresh);
  });

  it('creates a new session on every login and drops the previous one from the same browser', async () => {
    const u = await createUser(t.db);
    const a = t.agent();
    await a.login(u.username);
    const first = a.cookie!;
    await a.login(u.username);
    expect(a.cookie).not.toBe(first);
    const old = t.agent();
    old.cookie = first;
    expect((await old.get('/api/auth/me')).status).toBe(401);
    expect((await a.get('/api/auth/me')).status).toBe(200);
  });

  it('treats sessions of disabled or pending-deletion users as invalid and deletes them', async () => {
    const u = await createUser(t.db);
    const a = t.agent();
    await a.login(u.username);
    const id = hashToken(a.cookie!.split('=')[1]!);
    await t.db.update(users).set({ status: 'disabled' }).where(eq(users.id, u.id));
    expect((await a.get('/api/auth/me')).status).toBe(401);
    expect(await t.db.select().from(sessions).where(eq(sessions.id, id))).toHaveLength(0);
  });

  it('expires user sessions by idle time (14 days) and by absolute time (30 days, even when active)', async () => {
    const u = await createUser(t.db);
    const idle = t.agent();
    await idle.login(u.username);
    t.clock.advance(14 * DAY + MIN);
    expect((await idle.get('/api/auth/me')).status).toBe(401);

    const active = t.agent();
    await active.login(u.username);
    for (const day of [13, 26]) {
      t.clock.advance(13 * DAY);
      expect((await active.get('/api/auth/me')).status, `day ${day}`).toBe(200);
    }
    t.clock.advance(13 * DAY); // day 39 > 30 days absolute
    expect((await active.get('/api/auth/me')).status).toBe(401);
  });

  // For now admins keep the same lifetimes as users (to reconsider at the end; it was 30 minutes / 12 hours).
  it('expires admin sessions like user sessions: 14 days idle, 30 days absolute', async () => {
    const admin = await createUser(t.db, { role: 'admin' });
    const idle = t.agent();
    await idle.login(admin.username);
    t.clock.advance(13 * DAY);
    expect((await idle.get('/api/auth/me')).status).toBe(200);
    t.clock.advance(14 * DAY + MIN);
    expect((await idle.get('/api/auth/me')).status).toBe(401);

    const active = t.agent();
    await active.login(admin.username);
    for (let i = 0; i < 2; i++) {
      t.clock.advance(13 * DAY);
      expect((await active.get('/api/auth/me')).status).toBe(200);
    }
    t.clock.advance(13 * DAY);
    expect((await active.get('/api/auth/me')).status).toBe(401);
  });

  it('slides the idle expiry at most once per interval', async () => {
    const u = await createUser(t.db);
    const a = t.agent();
    await a.login(u.username);
    const id = hashToken(a.cookie!.split('=')[1]!);
    const read = async () => (await t.db.select().from(sessions).where(eq(sessions.id, id)))[0]!;
    const before = await read();
    t.clock.advance(5 * MIN);
    await a.get('/api/auth/me');
    expect((await read()).lastSeenAt.getTime()).toBe(before.lastSeenAt.getTime());
    t.clock.advance(6 * MIN);
    await a.get('/api/auth/me');
    expect((await read()).lastSeenAt.getTime()).toBeGreaterThan(before.lastSeenAt.getTime());
  });

  it('logs out (row deleted, cookie cleared) and logs out the other sessions only', async () => {
    const u = await createUser(t.db);
    const a = t.agent();
    const b = t.agent();
    await a.login(u.username);
    await b.login(u.username);
    expect((await a.post('/api/auth/logout-others')).status).toBe(204);
    // Ended from elsewhere: that browser is told to empty its cache too.
    const dead = await b.get('/api/auth/me');
    expect(dead.status).toBe(401);
    expect(dead.headers.get('clear-site-data')).toBe('"cache"');
    const alive = await a.get('/api/auth/me');
    expect(alive.status).toBe(200);
    expect(alive.headers.get('clear-site-data')).toBeNull();
    const token = a.cookie!;
    const out = await a.post('/api/auth/logout');
    expect(out.status).toBe(204);
    expect(out.setCookies[0]).toMatch(/Max-Age=0/);
    // The photos in the browser cache go with the session; nothing else (preferences, service worker).
    expect(out.headers.get('clear-site-data')).toBe('"cache"');
    const replay = t.agent();
    replay.cookie = token;
    expect((await replay.get('/api/auth/me')).status).toBe(401);
    // Logging out twice is harmless.
    expect((await a.post('/api/auth/logout')).status).toBe(204);
  });

  it('lists sessions, revokes another one, hides other users sessions and refuses the current one', async () => {
    const u = await createUser(t.db);
    const other = await createUser(t.db);
    const a = t.agent();
    const b = t.agent();
    const stranger = t.agent();
    await a.login(u.username);
    await b.login(u.username);
    await stranger.login(other.username);
    const list = (await a.get('/api/auth/sessions')).body.sessions!;
    expect(list).toHaveLength(2);
    expect(list.filter((s) => s.current)).toHaveLength(1);
    const strangerId = (await stranger.get('/api/auth/sessions')).body.sessions![0]!.id;
    expect((await a.del(`/api/auth/sessions/${strangerId}`)).status).toBe(404);
    expect((await stranger.get('/api/auth/me')).status).toBe(200);
    const currentId = list.find((s) => s.current)!.id;
    const cur = await a.del(`/api/auth/sessions/${currentId}`);
    expect(cur.status).toBe(409);
    expect(cur.body.error?.code).toBe('auth.cannot_revoke_current');
    const otherId = list.find((s) => !s.current)!.id;
    expect((await a.del(`/api/auth/sessions/${otherId}`)).status).toBe(204);
    expect((await b.get('/api/auth/me')).status).toBe(401);
    expect((await a.get('/api/auth/sessions')).body.sessions).toHaveLength(1);
  });

  it('saves the account language, also during the first-access steps', async () => {
    const u = await createUser(t.db, { mustChangePassword: true });
    const a = t.agent();
    expect((await a.login(u.username)).body.me?.locale).toBeNull();
    expect((await a.put('/api/auth/locale', { locale: 'en' })).status).toBe(204);
    expect((await a.get('/api/auth/me')).body.locale).toBe('en');
    expect((await a.put('/api/auth/locale', { locale: 'it' })).status).toBe(204);
    expect((await a.get('/api/auth/me')).body).toMatchObject({ locale: 'it', step: 'change_password' });
    expect((await a.put('/api/auth/locale', { locale: 'fr' })).status).toBe(400);
    expect((await t.agent().put('/api/auth/locale', { locale: 'en' })).status).toBe(401);
  });

  it('GET /me without a session is 401 auth.unauthenticated', async () => {
    const res = await t.agent().get('/api/auth/me');
    expect(res.status).toBe(401);
    expect(res.body.error?.code).toBe('auth.unauthenticated');
    expect(res.body.error?.requestId).toBe(res.headers.get('X-Request-Id'));
  });

  describe('password change', () => {
    it('forces change_password first and blocks every other route', async () => {
      const u = await createUser(t.db, { mustChangePassword: true });
      const a = t.agent();
      const login = await a.login(u.username);
      expect(login.body.step).toBe('change_password');
      expect((await a.get('/api/version')).status).toBe(200);
      expect((await a.get('/api/auth/me')).body.step).toBe('change_password');
      for (const [m, p] of [
        ['GET', '/api/auth/sessions'],
        ['POST', '/api/auth/2fa/setup'],
        ['POST', '/api/auth/2fa'],
        ['POST', '/api/auth/reauth'],
        ['POST', '/api/auth/logout-others'],
      ] as const) {
        const res = await a.send(m, p, m === 'POST' ? {} : undefined);
        expect(res.status, `${m} ${p}`).toBe(403);
        expect(res.body.error?.code).toBe('auth.step_required');
      }
    });

    it('enforces the policy with field errors', async () => {
      const u = await createUser(t.db, { mustChangePassword: true });
      const a = t.agent();
      await a.login(u.username);
      const change = (newPassword: string, currentPassword = u.password) =>
        a.post('/api/auth/password', { currentPassword, newPassword });
      const field = async (pw: string) => (await change(pw)).body.error?.fields?.newPassword;
      expect(await field('short')).toBe('auth.errors.password_too_short');
      expect(await field('x'.repeat(129))).toBe('auth.errors.password_too_long');
      expect(await field('password1234')).toBe('auth.errors.password_weak');
      expect(await field(`Zk8!-${u.username.toUpperCase()}-q2Wv#9`)).toBe('auth.errors.password_contains_username');
      expect(await field(u.password)).toBe('auth.errors.password_same');
      const wrong = await change('Zr4$hN8e-Wq3y@cLd', 'not my password 123');
      expect(wrong.status).toBe(401);
    });

    it('changes the password, rotates the token and revokes the other sessions', async () => {
      const u = await createUser(t.db, { mustChangePassword: true });
      const a = t.agent();
      const other = t.agent();
      await a.login(u.username);
      await other.login(u.username);
      const before = a.cookie;
      const res = await a.post('/api/auth/password', { currentPassword: u.password, newPassword: 'Zr4$hN8e-Wq3y@cLd' });
      expect(res.status).toBe(200);
      expect(res.body.step).toBe('done');
      expect(a.cookie).not.toBe(before);
      const old = t.agent();
      old.cookie = before;
      expect((await old.get('/api/auth/me')).status).toBe(401);
      expect((await other.get('/api/auth/me')).status).toBe(401);
      expect((await a.get('/api/auth/me')).status).toBe(200);
      const row = await getUser(t.db, u.id);
      expect(row.mustChangePassword).toBe(false);
      expect(row.passwordChangedAt).not.toBeNull();
      expect((await t.agent().login(u.username, u.password)).status).toBe(401);
      expect((await t.agent().login(u.username, 'Zr4$hN8e-Wq3y@cLd')).status).toBe(200);
      expect(STRONG_PASSWORD).not.toBe('Zr4$hN8e-Wq3y@cLd');
    });

    it('never locks because of new passwords refused by the policy', async () => {
      const u = await createUser(t.db, { mustChangePassword: true });
      const a = t.agent();
      await a.login(u.username);
      const change = (newPassword: string) =>
        a.post('/api/auth/password', { currentPassword: u.password, newPassword });
      for (let i = 0; i < 7; i++) expect((await change('short')).status, `try ${i}`).toBe(400);
      expect((await change('Zr4$hN8e-Wq3y@cLd')).status).toBe(200);
    });

    it('a session revoked in the meantime changes nothing and is not brought back', async () => {
      const u = await createUser(t.db);
      const a = t.agent();
      await a.login(u.username);
      const state = await loadSession(t.db, a.cookie!.split('=')[1]!, t.clock.now());
      await t.db.delete(sessions).where(eq(sessions.userId, u.id));
      await expect(rotateSession(t.db, state!, { now: t.clock.now() })).rejects.toMatchObject({
        status: 401,
        code: 'auth.unauthenticated',
      });
      expect(await t.db.select().from(sessions).where(eq(sessions.userId, u.id))).toHaveLength(0);
    });

    it('lets only one of two simultaneous changes from two sessions through', async () => {
      const u = await createUser(t.db);
      const a = t.agent();
      const b = t.agent();
      await a.login(u.username);
      await b.login(u.username);
      const replies = await Promise.all(
        [a, b].map((agent, i) =>
          agent.post('/api/auth/password', { currentPassword: u.password, newPassword: `Zr4$hN8e-Wq3y@cLd${i}` }),
        ),
      );
      expect(replies.map((r) => r.status).sort()).toEqual([200, 401]);
      const winner = replies.findIndex((r) => r.status === 200);
      expect((await t.agent().login(u.username, `Zr4$hN8e-Wq3y@cLd${winner}`)).status).toBe(200);
      expect(await t.db.select().from(sessions).where(eq(sessions.userId, u.id))).toHaveLength(2);
    });

    it('rejects a pwned password when HIBP is enabled and accepts when it is unreachable', async () => {
      const { createHash } = await import('node:crypto');
      const pw = 'Zr4$hN8e-Wq3y@cLd';
      const sha = createHash('sha1').update(pw).digest('hex').toUpperCase();
      const mk = (impl: () => Promise<{ ok: boolean; text(): Promise<string> }>) =>
        makeTestApp(database.db, { hibpFetch: impl });
      for (const [impl, expected] of [
        [async () => ({ ok: true, text: async () => `${sha.slice(5)}:9` }), 400],
        [
          async () => {
            throw new Error('offline');
          },
          200,
        ],
      ] as const) {
        const app = mk(impl);
        const u = await createUser(app.db, { mustChangePassword: true });
        const a = app.agent();
        await a.login(u.username);
        const res = await a.post('/api/auth/password', { currentPassword: u.password, newPassword: pw });
        expect(res.status).toBe(expected);
        if (expected === 400) expect(res.body.error?.fields?.newPassword).toBe('auth.errors.password_pwned');
      }
    });
  });
});
