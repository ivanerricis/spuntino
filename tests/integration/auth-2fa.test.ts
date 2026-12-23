import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { generateTemporaryPassword, createAdmin, resetPassword, UserCommandError } from '../../src/server/auth/users';
import { auditLog, authThrottle, recoveryCodes, sessions, totpCredentials } from '../../src/server/db/schema';
import {
  MIN,
  NEW_STRONG_PASSWORD,
  codeFor,
  createUser,
  enableTotp,
  getUser,
  makeTestApp,
  uniqueName,
  type Agent,
  type TestApp,
} from './helpers/auth';
import { setupAuthDatabase, testDatabaseUrl } from './helpers/db';

describe.skipIf(!testDatabaseUrl)('auth: 2FA, recovery codes, reauth, admin bootstrap', { timeout: 30_000 }, () => {
  let database: Awaited<ReturnType<typeof setupAuthDatabase>>;
  let t: TestApp;

  beforeAll(async () => {
    database = await setupAuthDatabase();
    t = makeTestApp(database.db);
  }, 60_000);
  afterAll(async () => {
    await database?.close();
  });

  /** A user with 2FA on, plus their secret and recovery codes. */
  async function userWith2fa(role: 'user' | 'admin' = 'user') {
    const u = await createUser(t.db, { role });
    const a = t.agent();
    await a.login(u.username);
    const { secret, recoveryCodes } = await enableTotp(a);
    // The elevation used to turn it on is over.
    t.clock.advance(11 * MIN);
    return { u, secret, recoveryCodes, a };
  }
  const challenge = async (u: { username: string; password: string }, agent: Agent = t.agent()) => {
    const res = await agent.login(u.username, u.password);
    expect(res.body.step).toBe('totp');
    return agent;
  };

  it('bootstraps a fresh admin from the CLI function: change password, then set up 2FA, then done', async () => {
    const name = uniqueName('adm');
    const created = await createAdmin(t.db, name, t.clock.now());
    expect(created.temporaryPassword).toMatch(/^[a-z2-9]{5}(-[a-z2-9]{5}){3}$/);
    const row = await getUser(t.db, created.id);
    expect(row).toMatchObject({ role: 'admin', mustChangePassword: true, mustSetup2fa: true });
    await expect(createAdmin(t.db, name)).rejects.toMatchObject({ reason: 'exists' });
    await expect(createAdmin(t.db, 'A!')).rejects.toBeInstanceOf(UserCommandError);

    const a = t.agent();
    expect((await a.login(name, created.temporaryPassword)).body.step).toBe('change_password');
    const changed = await a.post('/api/auth/password', {
      currentPassword: created.temporaryPassword,
      newPassword: NEW_STRONG_PASSWORD,
    });
    expect(changed.body.step).toBe('add_email');
    const added = await a.post('/api/auth/email', { email: `${name}@example.test` });
    expect(added.body).toMatchObject({ outcome: 'saved', me: { step: 'setup_2fa' } });
    // Only setup routes (and me/logout) are open now.
    const blocked = await a.get('/api/auth/sessions');
    expect(blocked.status).toBe(403);
    expect(blocked.body.error?.code).toBe('auth.step_required');
    expect((await a.post('/api/auth/password', {})).status).toBe(403);

    const setup = await a.post('/api/auth/2fa/setup');
    expect(setup.status).toBe(200);
    expect(setup.body.otpauthUri).toContain('otpauth://totp/Spuntino%3A');
    // The only URL in the URI is the logo, built from APP_BASE_URL (never hardcoded).
    expect(new URL(setup.body.otpauthUri!.replace('otpauth:', 'http:')).searchParams.get('image')).toBe(
      'https://spuntino.test/icon-512.png',
    );
    expect(setup.body.qrSvg).toContain('<svg');
    expect(setup.body.secret).toMatch(/^([A-Z2-7]{4} ?)+$/);
    // The secret is stored encrypted, never in clear.
    const [cred] = await t.db.select().from(totpCredentials).where(eq(totpCredentials.userId, created.id));
    expect(cred!.confirmedAt).toBeNull();
    expect(cred!.secretEnc.toString('latin1')).not.toContain(setup.body.secret!.replace(/ /g, ''));

    const bad = await a.post('/api/auth/2fa/confirm', { code: '000000' });
    expect(bad.status).toBe(401);
    const ok = await a.post('/api/auth/2fa/confirm', { code: codeFor(setup.body.secret!, t.clock.now()) });
    expect(ok.status).toBe(200);
    expect(ok.body.recoveryCodes).toHaveLength(10);
    for (const code of ok.body.recoveryCodes!) expect(code).toMatch(/^[A-Z0-9]{5}-[A-Z0-9]{5}$/);
    const me = await a.get('/api/auth/me');
    expect(me.body).toMatchObject({ step: 'done', twoFactorEnabled: true });
    expect((await getUser(t.db, created.id)).mustSetup2fa).toBe(false);
    // The recovery codes are stored hashed.
    const stored = await t.db.select().from(recoveryCodes).where(eq(recoveryCodes.userId, created.id));
    expect(stored).toHaveLength(10);
    expect(stored.every((r) => r.codeHash.startsWith('$argon2id$') && r.usedAt === null)).toBe(true);
    const actions = (await t.db.select().from(auditLog).where(eq(auditLog.actorId, created.id))).map((r) => r.action);
    expect(actions).toEqual(expect.arrayContaining(['auth.password_changed', 'auth.2fa_enabled']));
  });

  it('refuses to start setup again while 2FA is on, and confirm without setup', async () => {
    const { a } = await userWith2fa();
    const again = await a.post('/api/auth/2fa/setup');
    expect(again.status).toBe(409);
    expect(again.body.error?.code).toBe('auth.2fa_already_enabled');
    const fresh = await createUser(t.db);
    const b = t.agent();
    await b.login(fresh.username);
    const none = await b.post('/api/auth/2fa/confirm', { code: '123456' });
    expect(none.status).toBe(409);
    expect(none.body.error?.code).toBe('auth.2fa_not_pending');
  });

  it('logs in with a TOTP code and rotates to a full session; the partial cookie dies', async () => {
    const { u, secret } = await userWith2fa();
    const a = await challenge(u);
    const partialCookie = a.cookie;
    // A partial session can only complete 2FA.
    expect((await a.get('/api/auth/sessions')).body.error?.code).toBe('auth.step_required');
    expect((await a.get('/api/auth/me')).body).toMatchObject({ step: 'totp', show2faReminder: false });
    const res = await a.post('/api/auth/2fa', { code: codeFor(secret, t.clock.now()) });
    expect(res.status).toBe(200);
    expect(res.body.step).toBe('done');
    expect(a.cookie).not.toBe(partialCookie);
    const old = t.agent();
    old.cookie = partialCookie;
    expect((await old.get('/api/auth/me')).status).toBe(401);
    expect((await a.get('/api/auth/sessions')).status).toBe(200);
    expect(((await getUser(t.db, u.id)).lastLoginAt ?? null) !== null).toBe(true);
  });

  it('refuses a replayed code, a wrong code and a code outside the ±1 window', async () => {
    const { u, secret } = await userWith2fa();
    const first = await challenge(u);
    const code = codeFor(secret, t.clock.now());
    expect((await first.post('/api/auth/2fa', { code })).status).toBe(200);
    const replay = await challenge(u);
    const res = await replay.post('/api/auth/2fa', { code });
    expect(res.status).toBe(401);
    expect(res.body.error?.code).toBe('auth.invalid_code');
    // Four steps ahead is outside the ±1 window.
    const tooFar = codeFor(secret, new Date(t.clock.now().getTime() + 120_000));
    expect((await replay.post('/api/auth/2fa', { code: tooFar })).status).toBe(401);
    // One step in the future is accepted (window +1) and newer than the used one.
    const ahead = codeFor(secret, new Date(t.clock.now().getTime() + 30_000));
    expect((await replay.post('/api/auth/2fa', { code: ahead })).status).toBe(200);
  });

  it('validates the 2FA body', async () => {
    const { u } = await userWith2fa();
    const a = await challenge(u);
    const res = await a.post('/api/auth/2fa', { code: 'abc' });
    expect(res.status).toBe(400);
    expect(res.body.error?.fields).toEqual({ code: 'auth.errors.totp_format' });
    const rec = await a.post('/api/auth/2fa', { recoveryCode: 'x' });
    expect(rec.body.error?.fields).toEqual({ recoveryCode: 'auth.errors.recovery_format' });
  });

  it('after 5 wrong codes the challenge is gone and the user must restart from the password', async () => {
    const { u, secret } = await userWith2fa();
    const a = await challenge(u);
    for (let i = 0; i < 4; i++) {
      const r = await a.post('/api/auth/2fa', { code: '000000' });
      expect(r.body.error?.code).toBe('auth.invalid_code');
    }
    const fifth = await a.post('/api/auth/2fa', { code: '000000' });
    expect(fifth.status).toBe(401);
    expect(fifth.body.error?.code).toBe('auth.challenge_expired');
    expect((await a.post('/api/auth/2fa', { code: codeFor(secret, t.clock.now()) })).body.error?.code).toBe(
      'auth.challenge_expired',
    );
    // The per-user 2FA limiter is now saturated as well: a fresh challenge is throttled.
    const again = await challenge(u);
    const locked = await again.post('/api/auth/2fa', { code: codeFor(secret, t.clock.now()) });
    expect(locked.status).toBe(429);
    expect(locked.headers.get('Retry-After')).not.toBeNull();
    t.clock.advance(11 * MIN);
    const retry = await challenge(u);
    expect((await retry.post('/api/auth/2fa', { code: codeFor(secret, t.clock.now()) })).status).toBe(200);
  });

  const failedCodes = async (userId: string) =>
    (await t.db.select().from(auditLog).where(eq(auditLog.actorId, userId))).filter(
      (r) => r.action === 'auth.2fa_failed',
    ).length;

  it('checks at most 5 of many simultaneous wrong codes', async () => {
    const { u } = await userWith2fa();
    const a = await challenge(u);
    const cookie = a.cookie;
    const replies = await Promise.all(
      Array.from({ length: 25 }, () => {
        const same = t.agent();
        same.cookie = cookie;
        return same.post('/api/auth/2fa', { code: '000000' });
      }),
    );
    // Exactly the five reserved attempts are verified; the rest is refused (429, or the challenge is gone already).
    expect(await failedCodes(u.id)).toBe(5);
    expect(replies.filter((r) => r.status !== 401 && r.status !== 429)).toEqual([]);
  });

  it('lets one challenge become only one session, however many right codes arrive at once', async () => {
    const { u, recoveryCodes: codes } = await userWith2fa();
    const cookie = (await challenge(u)).cookie;
    const before = (await t.db.select().from(sessions).where(eq(sessions.userId, u.id))).length;
    const replies = await Promise.all(
      codes.slice(0, 4).map((recoveryCode) => {
        const same = t.agent();
        same.cookie = cookie;
        return same.post('/api/auth/2fa', { recoveryCode });
      }),
    );
    expect(replies.filter((r) => r.status === 200)).toHaveLength(1);
    for (const r of replies.filter((r) => r.status !== 200)) {
      expect([r.status, r.body.error?.code]).toEqual([401, 'auth.challenge_expired']);
    }
    // The partial session is gone, one full session took its place.
    expect(await t.db.select().from(sessions).where(eq(sessions.userId, u.id))).toHaveLength(before);
  });

  it('counts wrong reauth codes even with refused password changes in between', async () => {
    const { u, a } = await userWith2fa();
    for (let i = 0; i < 5; i++) {
      const res = await a.post('/api/auth/reauth', { password: u.password, code: '000000' });
      expect(res.status).toBe(401);
      if (i < 4) {
        const change = await a.post('/api/auth/password', { currentPassword: u.password, newPassword: 'short' });
        expect(change.status).toBe(400);
      }
    }
    expect((await a.post('/api/auth/reauth', { password: u.password, code: '000000' })).status).toBe(429);
  });

  it.each([
    ['reauth', { password: 'wrong password 123' }],
    ['password', { currentPassword: 'wrong password 123', newPassword: NEW_STRONG_PASSWORD }],
  ])('POST /%s checks at most 5 simultaneous wrong passwords', async (route, body) => {
    const u = await createUser(t.db);
    const a = t.agent();
    await a.login(u.username);
    const replies = await Promise.all(Array.from({ length: 20 }, () => a.post(`/api/auth/${route}`, body)));
    expect(replies.filter((r) => r.status === 401)).toHaveLength(5);
    expect(replies.filter((r) => r.status === 429)).toHaveLength(15);
  });

  it('the partial session expires after 5 minutes; POST /2fa without one is challenge_expired', async () => {
    const { u, secret } = await userWith2fa();
    const a = await challenge(u);
    t.clock.advance(5 * MIN + 1000);
    const res = await a.post('/api/auth/2fa', { code: codeFor(secret, t.clock.now()) });
    expect(res.body.error?.code).toBe('auth.challenge_expired');
    const nobody = await t.agent().post('/api/auth/2fa', { code: '123456' });
    expect(nobody.status).toBe(401);
    expect(nobody.body.error?.code).toBe('auth.challenge_expired');
  });

  it('recovery codes work once, in any letter case or with the dash, and are audited', async () => {
    const { u, secret, recoveryCodes: codes } = await userWith2fa();
    const first = await challenge(u);
    const res = await first.post('/api/auth/2fa', { recoveryCode: codes[0]!.toLowerCase() });
    expect(res.status).toBe(200);
    expect(res.body.step).toBe('done');
    const second = await challenge(u);
    const reuse = await second.post('/api/auth/2fa', { recoveryCode: codes[0] });
    expect(reuse.status).toBe(401);
    expect(reuse.body.error?.code).toBe('auth.invalid_code');
    expect((await second.post('/api/auth/2fa', { recoveryCode: codes[1]!.replace('-', '') })).status).toBe(200);
    const used = await t.db.select().from(recoveryCodes).where(eq(recoveryCodes.userId, u.id));
    expect(used.filter((r) => r.usedAt !== null)).toHaveLength(2);
    const audit = await t.db.select().from(auditLog).where(eq(auditLog.actorId, u.id));
    expect(audit.filter((r) => r.action === 'auth.recovery_code_used')).toHaveLength(2);
    // The login records which second factor was used.
    const methods = async () =>
      (await t.db.select().from(auditLog).where(eq(auditLog.actorId, u.id)))
        .filter((r) => r.action === 'auth.login')
        .map((r) => (r.metadata as { method?: string } | null)?.method);
    expect((await methods()).filter((m) => m === 'recovery')).toHaveLength(2);
    expect(await methods()).not.toContain('totp');
    const third = await challenge(u);
    expect((await third.post('/api/auth/2fa', { code: codeFor(secret, t.clock.now()) })).status).toBe(200);
    expect(await methods()).toContain('totp');
  });

  it('reauth needs password and code, elevates for 10 minutes and rotates the token', async () => {
    const { u, secret, a } = await userWith2fa();
    // `a` is still the full session used for setup.
    expect((await a.get('/api/auth/me')).body.elevatedUntil).toBeNull();
    const missing = await a.post('/api/auth/reauth', { password: u.password });
    expect(missing.status).toBe(400);
    expect(missing.body.error?.fields).toEqual({ code: 'auth.errors.required' });
    expect(
      (await a.post('/api/auth/reauth', { password: 'wrong password 123', code: '000000' })).body.error?.code,
    ).toBe('auth.invalid_credentials');
    expect((await a.post('/api/auth/reauth', { password: u.password, code: '000000' })).body.error?.code).toBe(
      'auth.invalid_code',
    );
    const before = a.cookie;
    const ok = await a.post('/api/auth/reauth', { password: u.password, code: codeFor(secret, t.clock.now()) });
    expect(ok.status).toBe(200);
    expect(ok.body.elevatedUntil).toBe(new Date(t.clock.now().getTime() + 10 * MIN).toISOString());
    expect(a.cookie).not.toBe(before);
    const old = t.agent();
    old.cookie = before;
    expect((await old.get('/api/auth/me')).status).toBe(401);
    t.clock.advance(10 * MIN + 1000);
    expect((await a.get('/api/auth/me')).body.elevatedUntil).toBeNull();
  });

  it('reauth is rate limited like login', async () => {
    const u = await createUser(t.db);
    const a = t.agent();
    await a.login(u.username);
    for (let i = 0; i < 5; i++) await a.post('/api/auth/reauth', { password: 'wrong password 123' });
    const locked = await a.post('/api/auth/reauth', { password: u.password });
    expect(locked.status).toBe(429);
    expect(locked.body.error?.code).toBe('auth.too_many_attempts');
  });

  it('accepts a recovery code to re-authenticate, once, and only after the right password', async () => {
    const { u, recoveryCodes: codes, a } = await userWith2fa();
    const reauth = (body: Record<string, string>) => a.post('/api/auth/reauth', body);
    const unused = async () =>
      (await t.db.select().from(recoveryCodes).where(eq(recoveryCodes.userId, u.id))).filter((r) => r.usedAt === null)
        .length;

    const wrong = await reauth({ password: 'wrong password 123', recoveryCode: codes[0]! });
    expect(wrong.body.error?.code).toBe('auth.invalid_credentials');
    expect(await unused()).toBe(10);
    const both = await reauth({ password: u.password, code: '000000', recoveryCode: codes[0]! });
    expect([both.status, both.body.error?.fields]).toEqual([400, { recoveryCode: 'auth.errors.invalid' }]);

    const ok = await reauth({ password: u.password, recoveryCode: codes[0]!.toLowerCase() });
    expect(ok.status).toBe(200);
    expect(ok.body.elevatedUntil).not.toBeNull();
    expect(await unused()).toBe(9);
    const actions = (await t.db.select().from(auditLog).where(eq(auditLog.actorId, u.id))).map((r) => r.action);
    expect(actions).toContain('auth.recovery_code_used');

    const reused = await reauth({ password: u.password, recoveryCode: codes[0]! });
    expect([reused.status, reused.body.error?.code]).toEqual([401, 'auth.invalid_code']);
    // Same limit as the app code: the refused reuse was the first failure.
    for (let i = 0; i < 4; i++)
      expect((await reauth({ password: u.password, recoveryCode: codes[0]! })).status).toBe(401);
    expect((await reauth({ password: u.password, recoveryCode: codes[1]! })).status).toBe(429);
    expect(await unused()).toBe(9);
  });

  it('ignores a recovery code when 2FA is off', async () => {
    const u = await createUser(t.db);
    const a = t.agent();
    await a.login(u.username);
    const res = await a.post('/api/auth/reauth', { password: u.password, recoveryCode: 'ABCDE-FGH2J' });
    expect(res.status).toBe(200);
    const actions = (await t.db.select().from(auditLog).where(eq(auditLog.actorId, u.id))).map((r) => r.action);
    expect(actions).not.toContain('auth.recovery_code_used');
    const replace = await a.post('/api/auth/2fa/replace');
    expect([replace.status, replace.body.error?.code]).toEqual([409, 'auth.2fa_not_enabled']);
  });

  it.each(['user', 'admin'] as const)(
    'replaces the phone of an account (%s)',
    async (role) => {
      const { u, secret, recoveryCodes: oldCodes, a } = await userWith2fa(role);
      const other = await challenge(u);
      expect((await other.post('/api/auth/2fa', { code: codeFor(secret, t.clock.now()) })).status).toBe(200);

      const early = await a.post('/api/auth/2fa/replace');
      expect(early.body.error?.code).toBe('auth.reauth_required');
      // A lost phone: a recovery code is enough to get here.
      await a.post('/api/auth/reauth', { password: u.password, recoveryCode: oldCodes[0] });
      const partial = await challenge(u);
      expect((await partial.post('/api/auth/2fa/replace')).body.error?.code).toBe('auth.step_required');
      expect((await a.post('/api/auth/2fa/replace')).status).toBe(204);

      expect((await other.get('/api/auth/me')).status).toBe(401);
      expect((await partial.get('/api/auth/me')).status).toBe(401);
      expect((await a.get('/api/auth/me')).body).toMatchObject({
        step: 'setup_2fa',
        twoFactorEnabled: false,
        elevatedUntil: null,
      });
      expect(await t.db.select().from(totpCredentials).where(eq(totpCredentials.userId, u.id))).toHaveLength(0);
      expect(await t.db.select().from(recoveryCodes).where(eq(recoveryCodes.userId, u.id))).toHaveLength(0);
      for (const url of ['/api/auth/sessions', '/api/places']) {
        expect((await a.get(url)).body.error?.code).toBe('auth.step_required');
      }
      expect((await a.post('/api/auth/2fa/replace')).body.error?.code).toBe('auth.step_required');
      // The next login is held at the same step.
      const again = t.agent();
      expect((await again.login(u.username, u.password)).body.step).toBe('setup_2fa');

      const fresh = await enableTotp(a);
      expect(fresh.status).toBe(200);
      expect(fresh.secret).not.toBe(secret);
      expect((await a.get('/api/auth/me')).body).toMatchObject({ step: 'done', twoFactorEnabled: true });
      const login = await challenge(u);
      expect((await login.post('/api/auth/2fa', { recoveryCode: oldCodes[1] })).status).toBe(401);
      expect((await login.post('/api/auth/2fa', { recoveryCode: fresh.recoveryCodes[0] })).status).toBe(200);
      const actions = (await t.db.select().from(auditLog).where(eq(auditLog.actorId, u.id))).map((r) => r.action);
      expect(actions).toContain('auth.2fa_replaced');
    },
    60_000,
  ); // about fifty Argon2 hashes: slow on a loaded machine

  it('refuses to disable 2FA or regenerate recovery codes without a recent reauth', async () => {
    const u = await createUser(t.db);
    const a = t.agent();
    await a.login(u.username);
    await enableTotp(a);
    // The elevation used to turn it on is over.
    t.clock.advance(11 * MIN);
    const denied = await a.post('/api/auth/2fa/disable');
    expect(denied.status).toBe(403);
    expect(denied.body.error?.code).toBe('auth.reauth_required');
    const regenDenied = await a.post('/api/auth/2fa/recovery-codes');
    expect(regenDenied.body.error?.code).toBe('auth.reauth_required');

    expect((await a.get('/api/auth/me')).body.twoFactorEnabled).toBe(true);
  });

  it('regenerates recovery codes (old ones die) and disables 2FA after elevation', async () => {
    const { u, secret, recoveryCodes: oldCodes, a } = await userWith2fa();
    await a.post('/api/auth/reauth', { password: u.password, code: codeFor(secret, t.clock.now()) });
    const regen = await a.post('/api/auth/2fa/recovery-codes');
    expect(regen.status).toBe(200);
    expect(regen.body.recoveryCodes).toHaveLength(10);
    expect(regen.body.recoveryCodes).not.toEqual(oldCodes);
    const login = await challenge(u);
    expect((await login.post('/api/auth/2fa', { recoveryCode: oldCodes[0] })).status).toBe(401);
    expect((await login.post('/api/auth/2fa', { recoveryCode: regen.body.recoveryCodes![0] })).status).toBe(200);

    const off = await a.post('/api/auth/2fa/disable');
    expect(off.status).toBe(204);
    expect(await t.db.select().from(totpCredentials).where(eq(totpCredentials.userId, u.id))).toHaveLength(0);
    expect(await t.db.select().from(recoveryCodes).where(eq(recoveryCodes.userId, u.id))).toHaveLength(0);
    expect((await a.post('/api/auth/2fa/disable')).body.error?.code).toBe('auth.2fa_not_enabled');
    expect((await a.post('/api/auth/2fa/recovery-codes')).body.error?.code).toBe('auth.2fa_not_enabled');
    const plain = await t.agent().login(u.username, u.password);
    expect(plain.body.step).toBe('done');
    const audit = await t.db.select().from(auditLog).where(eq(auditLog.actorId, u.id));
    expect(audit.map((r) => r.action)).toEqual(expect.arrayContaining(['auth.2fa_disabled', 'auth.reauth']));
  });

  it('asks who is there before turning 2FA on, and closes the other sessions once it is confirmed', async () => {
    const u = await createUser(t.db);
    const [a, other] = [t.agent(), t.agent()];
    await a.login(u.username);
    await other.login(u.username);
    const refused = await a.post('/api/auth/2fa/setup');
    expect([refused.status, refused.body.error?.code]).toEqual([403, 'auth.reauth_required']);
    expect(await t.db.select().from(totpCredentials).where(eq(totpCredentials.userId, u.id))).toHaveLength(0);

    expect((await a.post('/api/auth/reauth', { password: u.password })).status).toBe(200);
    const setup = await a.post('/api/auth/2fa/setup');
    expect(setup.status).toBe(200);
    // Scanning may outlast the elevation: the confirmation does not ask again.
    t.clock.advance(11 * MIN);
    expect((await other.get('/api/auth/me')).status).toBe(200);
    const ok = await a.post('/api/auth/2fa/confirm', { code: codeFor(setup.body.secret!, t.clock.now()) });
    expect(ok.status).toBe(200);
    expect((await other.get('/api/auth/me')).status).toBe(401);
    expect((await a.get('/api/auth/me')).body).toMatchObject({ step: 'done', twoFactorEnabled: true });
    const rows = await t.db.select().from(auditLog).where(eq(auditLog.actorId, u.id));
    expect(rows.find((r) => r.action === 'auth.sessions_revoked')?.metadata).toEqual({ count: 1 });
  });

  /** Makes one statement on the account's rows fail, to check that nothing else is written either. */
  async function failingOn(table: 'sessions' | 'recovery_codes', userId: string, run: () => Promise<void>) {
    const name = `fail_${table}_${userId.replaceAll('-', '')}`;
    await t.db.execute(
      sql.raw(`create function ${name}() returns trigger language plpgsql as $$ begin raise exception 'test'; end $$`),
    );
    await t.db.execute(
      sql.raw(
        `create trigger ${name} before delete on ${table} for each row when (old.user_id = '${userId}') execute function ${name}()`,
      ),
    );
    try {
      await run();
    } finally {
      await t.db.execute(sql.raw(`drop function ${name}() cascade`));
    }
  }

  it('enables 2FA all or nothing', async () => {
    const u = await createUser(t.db, { mustSetup2fa: true });
    const [a, other] = [t.agent(), t.agent()];
    await a.login(u.username);
    await other.login(u.username);
    const setup = await a.post('/api/auth/2fa/setup');
    // The last write of the confirmation (closing the other session) fails.
    await failingOn('sessions', u.id, async () => {
      const res = await a.post('/api/auth/2fa/confirm', { code: codeFor(setup.body.secret!, t.clock.now()) });
      expect(res.status).toBe(500);
    });
    const [cred] = await t.db.select().from(totpCredentials).where(eq(totpCredentials.userId, u.id));
    expect(cred!.confirmedAt).toBeNull();
    expect((await getUser(t.db, u.id)).mustSetup2fa).toBe(true);
    expect(await t.db.select().from(recoveryCodes).where(eq(recoveryCodes.userId, u.id))).toHaveLength(0);
    expect(await t.db.select().from(sessions).where(eq(sessions.userId, u.id))).toHaveLength(2);
    const actions = (await t.db.select().from(auditLog).where(eq(auditLog.actorId, u.id))).map((r) => r.action);
    expect(actions).not.toContain('auth.2fa_enabled');
  });

  it('never confirms a secret from a setup restarted while the code was being confirmed', async () => {
    const u = await createUser(t.db, { mustSetup2fa: true });
    const a = t.agent();
    await a.login(u.username);
    const setup = await a.post('/api/auth/2fa/setup');
    const cred = async () => (await t.db.select().from(totpCredentials).where(eq(totpCredentials.userId, u.id)))[0]!;
    const confirm = a.post('/api/auth/2fa/confirm', { code: codeFor(setup.body.secret!, t.clock.now()) });
    // The code is accepted, then the recovery codes take a while to hash.
    while ((await cred()).lastUsedStep === null) await new Promise((r) => setTimeout(r, 2));
    expect((await a.post('/api/auth/2fa/setup')).status).toBe(200);
    const res = await confirm;
    expect([res.status, res.body.error?.code]).toEqual([409, 'auth.2fa_not_pending']);
    expect((await cred()).confirmedAt).toBeNull();
    expect((await getUser(t.db, u.id)).mustSetup2fa).toBe(true);
  });

  it('disables 2FA all or nothing', async () => {
    const { u, secret, a } = await userWith2fa();
    await a.post('/api/auth/reauth', { password: u.password, code: codeFor(secret, t.clock.now()) });
    await failingOn('recovery_codes', u.id, async () => {
      expect((await a.post('/api/auth/2fa/disable')).status).toBe(500);
    });
    expect(await t.db.select().from(totpCredentials).where(eq(totpCredentials.userId, u.id))).toHaveLength(1);
    expect((await a.post('/api/auth/2fa/disable')).status).toBe(204);
  });

  it('logs one lock entry when a lock starts on a code or password check, none for refused requests', async () => {
    const { u, a } = await userWith2fa();
    const locks = () =>
      t.db
        .select()
        .from(auditLog)
        .where(and(eq(auditLog.action, 'auth.login_locked'), eq(auditLog.targetId, u.id)));
    const change = { currentPassword: 'wrong password 123', newPassword: NEW_STRONG_PASSWORD };
    for (let i = 0; i < 5; i++) expect((await a.post('/api/auth/password', change)).status).toBe(401);
    for (let i = 0; i < 3; i++) {
      expect((await a.post('/api/auth/reauth', { password: 'x', code: '000000' })).status).toBe(429);
    }
    expect((await locks()).map((r) => r.metadata)).toEqual([{ scope: 'password' }]);

    const pending = await createUser(t.db, { mustSetup2fa: true });
    const b = t.agent();
    await b.login(pending.username);
    await b.post('/api/auth/2fa/setup');
    for (let i = 0; i < 7; i++) await b.post('/api/auth/2fa/confirm', { code: '000000' });
    const rows = await t.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, 'auth.login_locked'), eq(auditLog.targetId, pending.id)));
    expect(rows.map((r) => r.metadata)).toEqual([{ scope: '2fa' }]);
  });

  it('an admin can never disable 2FA, elevated or not', async () => {
    const { u, secret, a } = await userWith2fa('admin');
    await a.post('/api/auth/reauth', { password: u.password, code: codeFor(secret, t.clock.now()) });
    const res = await a.post('/api/auth/2fa/disable');
    expect(res.status).toBe(403);
    expect(res.body.error?.code).toBe('auth.2fa_required_for_admin');
    expect(await t.db.select().from(totpCredentials).where(eq(totpCredentials.userId, u.id))).toHaveLength(1);
  });

  it('admins without 2FA are held at setup_2fa; users with must_setup_2fa too', async () => {
    const admin = await createUser(t.db, { role: 'admin' });
    const a = t.agent();
    expect((await a.login(admin.username)).body.step).toBe('setup_2fa');
    const flagged = await createUser(t.db, { mustSetup2fa: true });
    const b = t.agent();
    expect((await b.login(flagged.username)).body.step).toBe('setup_2fa');
    expect((await b.get('/api/auth/sessions')).status).toBe(403);
    expect((await b.post('/api/auth/logout')).status).toBe(204);
  });

  it('reset-password gives a temporary password, revokes sessions and clears the login lock', async () => {
    const u = await createUser(t.db, { role: 'admin' });
    const a = t.agent();
    await a.login(u.username);
    const locker = t.agent();
    for (let i = 0; i < 5; i++) await locker.login(u.username, 'wrong password 123');
    expect((await locker.login(u.username, u.password)).status).toBe(429);
    const reset = await resetPassword(t.db, u.username, t.clock.now());
    expect(reset.temporaryPassword).toMatch(/^[a-z2-9]{5}(-[a-z2-9]{5}){3}$/);
    expect((await a.get('/api/auth/me')).status).toBe(401);
    expect((await getUser(t.db, u.id)).mustChangePassword).toBe(true);
    const fresh = t.agent();
    expect((await fresh.login(u.username, reset.temporaryPassword)).body.step).toBe('change_password');
    await expect(resetPassword(t.db, `nobody${u.username}`)).rejects.toMatchObject({ reason: 'not_found' });
    expect(await t.db.select().from(sessions).where(eq(sessions.userId, u.id))).toHaveLength(1);
    expect(
      await t.db
        .select()
        .from(authThrottle)
        .where(eq(authThrottle.key, `login:user:${u.username}`)),
    ).toHaveLength(0);
    expect(generateTemporaryPassword()).not.toBe(reset.temporaryPassword);
  });
});
