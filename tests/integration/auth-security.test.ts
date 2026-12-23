import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { purgeAuditOlderThan } from '../../src/server/audit/audit';
import { hashToken, purgeExpiredSessions } from '../../src/server/auth/sessions';
import { keys, purgeThrottle, reserveAttempt } from '../../src/server/auth/throttle';
import { auditLog, authThrottle, sessions } from '../../src/server/db/schema';
import { DAY, HOUR, STRONG_PASSWORD, codeFor, createUser, enableTotp, makeTestApp, type TestApp } from './helpers/auth';
import { setupAuthDatabase, testDatabaseUrl } from './helpers/db';

describe.skipIf(!testDatabaseUrl)('auth: HTTP hardening, cookies, logs, cleanup', { timeout: 30_000 }, () => {
  let database: Awaited<ReturnType<typeof setupAuthDatabase>>;
  let t: TestApp;

  beforeAll(async () => {
    database = await setupAuthDatabase();
    t = makeTestApp(database.db);
  }, 60_000);
  afterAll(async () => {
    await database?.close();
  });

  describe('CSRF and content negotiation', () => {
    it('rejects state-changing requests with a missing or foreign Origin', async () => {
      const a = t.agent();
      const u = await createUser(t.db);
      const body = { identifier: u.username, password: u.password };
      const missing = await a.send('POST', '/api/auth/login', body, { headers: { Origin: '' } });
      expect([missing.status, missing.body.error?.code]).toEqual([403, 'csrf']);
      for (const origin of ['https://evil.test', 'null', 'http://spuntino.test']) {
        const res = await a.send('POST', '/api/auth/login', body, { headers: { Origin: origin } });
        expect([res.status, res.body.error?.code], origin).toEqual([403, 'csrf']);
      }
      expect(a.cookie).toBeNull();
    });

    it('accepts no Origin only with Sec-Fetch-Site: same-origin', async () => {
      const a = t.agent();
      const u = await createUser(t.db);
      const body = { identifier: u.username, password: u.password };
      const ok = await a.send('POST', '/api/auth/login', body, {
        headers: { Origin: '', 'Sec-Fetch-Site': 'same-origin' },
      });
      expect(ok.status).toBe(200);
      const cross = await t
        .agent()
        .send('POST', '/api/auth/login', body, { headers: { Origin: '', 'Sec-Fetch-Site': 'cross-site' } });
      expect(cross.status).toBe(403);
    });

    it('does not check Origin on GET, and the check also covers unknown API paths', async () => {
      const a = t.agent();
      expect(
        (await a.send('GET', '/api/version', undefined, { headers: { Origin: 'https://evil.test' } })).status,
      ).toBe(200);
      expect((await a.send('POST', '/api/nope', {}, { headers: { Origin: 'https://evil.test' } })).status).toBe(403);
      expect((await a.post('/api/nope', {})).status).toBe(404);
    });

    it('requires application/json for requests with a body (415) and tolerates charset', async () => {
      const a = t.agent();
      const u = await createUser(t.db);
      const body = JSON.stringify({ identifier: u.username, password: u.password });
      const text = await a.send('POST', '/api/auth/login', undefined, {
        raw: body,
        headers: { 'Content-Type': 'text/plain' },
      });
      expect([text.status, text.body.error?.code]).toEqual([415, 'unsupported_media_type']);
      const form = await a.send('POST', '/api/auth/login', undefined, {
        raw: 'a=b',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      });
      expect(form.status).toBe(415);
      const ok = await a.send('POST', '/api/auth/login', undefined, {
        raw: body,
        headers: { 'Content-Type': 'Application/JSON; charset=utf-8' },
      });
      expect(ok.status).toBe(200);
      // No body, no content type: fine (logout).
      expect((await a.post('/api/auth/logout')).status).toBe(204);
    });

    it('limits request bodies to 64 KB (413)', async () => {
      const big = await t.agent().post('/api/auth/login', { identifier: 'x', password: 'p'.repeat(70 * 1024) });
      expect([big.status, big.body.error?.code]).toEqual([413, 'payload_too_large']);
    });
  });

  describe('session cookie', () => {
    const attrs = (cookie: string) => cookie.split(';').map((p) => p.trim());

    it('is __Host- prefixed, HttpOnly, Secure, SameSite=Lax, Path=/ and has no Domain when the base URL is https', async () => {
      const u = await createUser(t.db);
      const res = await t.agent().login(u.username);
      const cookie = res.setCookies[0]!;
      expect(cookie).toMatch(/^__Host-spuntino_session=[A-Za-z0-9_-]{43};/);
      const a = attrs(cookie);
      expect(a).toEqual(expect.arrayContaining(['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/']));
      expect(a.some((x) => /^domain=/i.test(x))).toBe(false);
      expect(a.find((x) => x.startsWith('Max-Age'))).toBeDefined();
    });

    it('uses the plain name without Secure over http (development)', async () => {
      const dev = makeTestApp(t.db, { env: { APP_BASE_URL: 'http://localhost:5173' } });
      const u = await createUser(dev.db);
      const res = await dev.agent().login(u.username);
      const cookie = res.setCookies[0]!;
      expect(cookie).toMatch(/^spuntino_session=/);
      expect(cookie).not.toMatch(/Secure/i);
      expect(attrs(cookie)).toEqual(expect.arrayContaining(['HttpOnly', 'SameSite=Lax', 'Path=/']));
    });

    it('stores only the SHA-256 of the token and a /24 prefix of the client IP', async () => {
      const u = await createUser(t.db);
      const a = t.agent({ ip: '203.0.113.77' });
      await a.login(u.username);
      const token = a.cookie!.split('=')[1]!;
      const [row] = await t.db
        .select()
        .from(sessions)
        .where(eq(sessions.id, hashToken(token)));
      expect(row!.id).toMatch(/^[0-9a-f]{64}$/);
      expect(row!.id).not.toBe(token);
      expect(row!.ipPrefix).toBe('203.0.113.0/24');
    });
  });

  describe('client IP behind a proxy', () => {
    it('trusts X-Forwarded-For (last hop) only when the socket peer is loopback', async () => {
      const proxied = makeTestApp(t.db, { env: { TRUST_PROXY: 'loopback' } });
      const u = await createUser(proxied.db);
      const login = async (peer: string) => {
        const a = proxied.agent({ ip: peer });
        await a.send(
          'POST',
          '/api/auth/login',
          { identifier: u.username, password: u.password },
          {
            headers: { 'X-Forwarded-For': '198.51.100.5, 203.0.113.9' },
          },
        );
        const [row] = await proxied.db
          .select()
          .from(sessions)
          .where(eq(sessions.id, hashToken(a.cookie!.split('=')[1]!)));
        return row!.ipPrefix;
      };
      expect(await login('127.0.0.1')).toBe('203.0.113.0/24');
      expect(await login('192.0.2.44')).toBe('192.0.2.0/24');
    });
  });

  describe('logs and audit', () => {
    it('never write passwords, TOTP codes, secrets or tokens to the logs', async () => {
      const app = makeTestApp(t.db);
      const u = await createUser(app.db);
      const setup = app.agent();
      await setup.login(u.username);
      const { secret } = await enableTotp(setup);
      const a = app.agent();
      await a.login(u.username, 'a wrong password 999');
      const login = await a.login(u.username, u.password);
      expect(login.body.step).toBe('totp');
      const code = codeFor(secret, app.clock.now());
      const token = a.cookie!.split('=')[1]!;
      expect((await a.post('/api/auth/2fa', { code })).status).toBe(200);
      const fullToken = a.cookie!.split('=')[1]!;
      const logs = app.logLines.join('\n');
      expect(logs.length).toBeGreaterThan(0);
      for (const secretValue of [
        u.password,
        'a wrong password 999',
        code,
        secret,
        secret.replace(/ /g, ''),
        token,
        fullToken,
      ]) {
        expect(logs).not.toContain(secretValue);
      }
    });

    it('records failed and locked logins without the password and without a stored username for unknown users', async () => {
      const a = t.agent();
      const ghost = `ghost${Date.now()}`;
      await a.login(ghost, 'a wrong password 999');
      const rows = await t.db.select().from(auditLog).where(eq(auditLog.action, 'auth.login'));
      const mine = rows.filter(
        (r) => r.result === 'denied' && r.ipPrefix === `${a.ip.split('.').slice(0, 3).join('.')}.0/24`,
      );
      expect(mine.length).toBeGreaterThan(0);
      expect(JSON.stringify(mine)).not.toContain(ghost);
      expect(JSON.stringify(mine)).not.toContain('wrong password');
    });
  });

  describe('cleanup jobs', () => {
    // Other files share this database and run in parallel: the jobs run with the real time and only
    // rows this test planted in the past may disappear.
    it('purges expired sessions, old throttle rows and audit entries beyond retention', async () => {
      const u = await createUser(t.db);
      const live = t.agent();
      await live.login(u.username);
      const now = new Date();
      const past = (ms: number) => new Date(now.getTime() - ms);
      const expiredId = 'e'.repeat(64);
      await t.db.insert(sessions).values({
        id: expiredId,
        userId: u.id,
        idleExpiresAt: past(HOUR),
        absoluteExpiresAt: past(HOUR),
        mfaVerifiedAt: past(2 * HOUR),
      });
      expect(await purgeExpiredSessions(t.db, now)).toBeGreaterThanOrEqual(1);
      expect(await t.db.select().from(sessions).where(eq(sessions.id, expiredId))).toHaveLength(0);
      expect((await live.get('/api/auth/me')).status).toBe(200);

      const stale = keys.loginUser(`stale${Date.now()}`);
      const fresh = keys.loginUser(`fresh${Date.now()}`);
      await reserveAttempt(t.db, stale, past(25 * HOUR));
      await reserveAttempt(t.db, fresh, past(23 * HOUR));
      await purgeThrottle(t.db, now);
      expect(await t.db.select().from(authThrottle).where(eq(authThrottle.key, stale))).toHaveLength(0);
      expect(await t.db.select().from(authThrottle).where(eq(authThrottle.key, fresh))).toHaveLength(1);

      await t.db.insert(auditLog).values({ action: 'auth.login', actorId: u.id, at: past(100 * DAY) });
      expect(await purgeAuditOlderThan(t.db, 90, now)).toBeGreaterThanOrEqual(1);
      const left = await t.db.select().from(auditLog).where(eq(auditLog.actorId, u.id));
      expect(left.every((r) => r.at > past(90 * DAY))).toBe(true);
    });
  });

  it('keeps the contract: login response step/me, password never echoed', async () => {
    const u = await createUser(t.db);
    const res = await t.agent().login(u.username, STRONG_PASSWORD);
    expect(JSON.stringify(res.body)).not.toContain(u.password);
    expect(JSON.stringify(res.body)).not.toContain('argon2');
  });
});
