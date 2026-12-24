import { eq, like } from 'drizzle-orm';
import type { AddEmailResponse, Me } from '@shared/auth';
import type { AdminUserDto } from '@shared/admin';
import type { EmailSettingsDto } from '@shared/email';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { auditLog, authThrottle, emailSettings, emailTokens, sessions, users } from '../../src/server/db/schema';
import type { MailTransportFactory, OutgoingMail } from '../../src/server/email/mailer';
import { resetPassword } from '../../src/server/auth/users';
import { runMaintenance } from '../../src/server/maintenance';
import { elevate, loginAdmin } from './helpers/api';
import {
  DAY,
  HOUR,
  MIN,
  NEW_STRONG_PASSWORD,
  STRONG_PASSWORD,
  createUser,
  enableTotp,
  getUser,
  makeTestApp,
  uniqueName,
  type Agent,
  type TestApp,
} from './helpers/auth';
import { setupAuthDatabase, testDatabaseUrl } from './helpers/db';

const SMTP_PASSWORD = 'smtp-s3cret-value';

/** Its own database: the SMTP settings are one global row that the other suites expect to be empty. */
describe.skipIf(!testDatabaseUrl)('email: address, confirmation, password reset, SMTP settings', () => {
  let database: Awaited<ReturnType<typeof setupAuthDatabase>>;
  let t: TestApp;
  const sent: OutgoingMail[] = [];
  const smtpOptions: Parameters<MailTransportFactory>[0][] = [];
  const pending: Promise<void>[] = [];
  let smtpFailure: string | null = null;

  const transport: MailTransportFactory = (options) => {
    smtpOptions.push(options);
    return {
      async sendMail(mail) {
        if (smtpFailure) throw new Error(smtpFailure);
        sent.push(mail);
      },
      close() {},
    };
  };
  /** Waits for the messages sent after the response. */
  const settle = async () => {
    await Promise.all(pending.splice(0));
  };
  const mailsTo = async (to: string) => {
    await settle();
    return sent.filter((m) => m.to === to);
  };
  const tokenFrom = (mail: OutgoingMail | undefined) => /#token=([A-Za-z0-9_-]+)/.exec(mail!.text)![1]!;
  const newAddress = () => `${uniqueName('m')}@example.test`;

  async function smtp(enabled: boolean) {
    const values = {
      enabled,
      host: 'smtp.example.test',
      port: 587,
      security: 'starttls' as const,
      username: null,
      passwordEnc: null,
      fromAddress: 'noreply@example.test',
    };
    await t.db
      .insert(emailSettings)
      .values({ id: 1, ...values })
      .onConflictDoUpdate({ target: emailSettings.id, set: values });
  }

  async function signedIn(o: Parameters<typeof createUser>[1] = {}) {
    const u = await createUser(t.db, o);
    const agent = t.agent();
    await agent.login(u.username);
    return { ...u, agent };
  }

  const addEmail = (agent: Agent, email: string) => agent.post<AddEmailResponse>('/api/auth/email', { email });
  const verify = (token: string, agent = t.agent()) =>
    agent.post<{ ok: true; me?: Me; error?: { code: string } }>('/api/auth/verify-email', { token });
  const forgot = (identifier: string, agent = t.agent()) => agent.post('/api/auth/forgot-password', { identifier });
  const reset = (token: string, newPassword = NEW_STRONG_PASSWORD) =>
    t.agent().post('/api/auth/reset-password', { token, newPassword });
  /** Asks for a reset link and reads it from the captured message. */
  async function resetToken(email: string) {
    const before = (await mailsTo(email)).length;
    await forgot(email);
    const mails = await mailsTo(email);
    expect(mails).toHaveLength(before + 1);
    return tokenFrom(mails.at(-1));
  }

  beforeAll(async () => {
    database = await setupAuthDatabase(2, 'email');
    t = makeTestApp(database.db, { mailTransport: transport, onBackgroundMail: (task) => void pending.push(task) });
    await t.db.delete(authThrottle);
  }, 60_000);

  beforeEach(async () => {
    await settle();
    smtpFailure = null;
    await smtp(true);
    await t.db.delete(authThrottle).where(like(authThrottle.key, 'forgot:%'));
  });

  afterAll(async () => {
    await settle();
    await database?.close();
  });

  it('tells the sign-in page whether reset by email works', async () => {
    expect((await t.agent().get('/api/auth/config')).body).toEqual({ passwordResetByEmail: true });
    await smtp(false);
    expect((await t.agent().get('/api/auth/config')).body).toEqual({ passwordResetByEmail: false });
    await t.db.delete(emailSettings);
    expect((await t.agent().get('/api/auth/config')).body).toEqual({ passwordResetByEmail: false });
  });

  describe('add_email step', () => {
    it('blocks everything else until an address is given', async () => {
      const u = await signedIn({ email: null });
      expect((await u.agent.get('/api/auth/me')).body).toMatchObject({ step: 'add_email', email: null });
      for (const url of ['/api/places', '/api/auth/sessions']) {
        const res = await u.agent.get(url);
        expect([res.status, res.body.error?.code]).toEqual([403, 'auth.step_required']);
      }
      // The public routes of the emails stay reachable with a half-finished session.
      expect((await u.agent.get('/api/auth/config')).status).toBe(200);
      expect((await forgot('nobody', u.agent)).status).toBe(200);
      expect((await verify('a'.repeat(43), u.agent)).body.error?.code).toBe('auth.token_invalid');
    });

    it('without SMTP saves the address at once, unverified, usable to sign in', async () => {
      await smtp(false);
      const u = await signedIn({ email: null });
      const email = newAddress();
      const res = await addEmail(u.agent, `  ${email.toUpperCase()} `);
      expect(res.body).toMatchObject({
        outcome: 'saved',
        me: { step: 'done', email, emailVerified: false, pendingEmail: null, emailEnabled: false },
      });
      expect((await t.agent().login(email)).body.step).toBe('done');
      expect((await t.agent().login(email.toUpperCase())).body.step).toBe('done');
      await forgot(email);
      expect(await mailsTo(email)).toHaveLength(0);

      const other = await signedIn({ email: null });
      const taken = await addEmail(other.agent, email);
      expect([taken.status, (taken.body as unknown as { error: { code: string } }).error.code]).toEqual([
        409,
        'auth.email_taken',
      ]);
      expect((await other.agent.get('/api/auth/me')).body.step).toBe('add_email');
    });

    it('with SMTP waits for the link: a pending address is no identifier until confirmed', async () => {
      const u = await signedIn({ email: null });
      const email = newAddress();
      const res = await addEmail(u.agent, email);
      expect(res.body).toMatchObject({
        outcome: 'sent',
        me: { step: 'done', email: null, emailVerified: false, pendingEmail: email, emailEnabled: true },
      });
      const [mail] = await mailsTo(email);
      expect(mail).toMatchObject({
        subject: 'Conferma la tua email per Spuntino',
        from: { name: 'Spuntino', address: 'noreply@example.test' },
      });
      expect(mail!.text).toContain(`https://spuntino.test/conferma-email#token=`);
      const token = tokenFrom(mail);
      // Only the hash is stored.
      const [row] = await t.db.select().from(emailTokens).where(eq(emailTokens.userId, u.id));
      expect(row!.tokenHash).not.toBe(token);

      expect((await t.agent().login(email)).status).toBe(401);
      await forgot(email);
      expect(await mailsTo(email)).toHaveLength(1);

      const done = await verify(token, u.agent);
      expect(done.body).toMatchObject({ ok: true, me: { email, emailVerified: true, pendingEmail: null } });
      expect((await t.agent().login(email)).body.step).toBe('done');
      expect((await verify(token)).body.error?.code).toBe('auth.token_invalid');
      const actions = (await t.db.select().from(auditLog).where(eq(auditLog.actorId, u.id))).map((a) => a.action);
      expect(actions).toEqual(expect.arrayContaining(['auth.email_added', 'auth.email_verified']));
    });

    it('confirms from a signed-out browser without handing out the profile', async () => {
      const u = await signedIn({ email: null });
      const email = newAddress();
      await addEmail(u.agent, email);
      const other = await signedIn();
      const res = await verify(tokenFrom((await mailsTo(email))[0]), other.agent);
      expect(res.body).toEqual({ ok: true });
    });

    it('needs a session to add an address', async () => {
      const res = await t.agent().post('/api/auth/email', { email: newAddress() });
      expect([res.status, res.body.error?.code]).toEqual([401, 'auth.unauthenticated']);
    });

    it('refuses a link once the account is disabled or the pending address has changed', async () => {
      const u = await signedIn({ email: null });
      const email = newAddress();
      await addEmail(u.agent, email);
      const token = tokenFrom((await mailsTo(email))[0]);
      await t.db.update(users).set({ status: 'disabled' }).where(eq(users.id, u.id));
      expect((await verify(token)).body.error?.code).toBe('auth.token_invalid');

      const v = await signedIn({ email: null });
      const first = newAddress();
      await addEmail(v.agent, first);
      const stale = tokenFrom((await mailsTo(first))[0]);
      // Changed outside the usual route (which would also cancel the link): the address must still match.
      await t.db.update(users).set({ pendingEmail: newAddress() }).where(eq(users.id, v.id));
      expect((await verify(stale)).body.error?.code).toBe('auth.token_invalid');
      expect((await t.db.select().from(users).where(eq(users.id, v.id)))[0]!.email).toBeNull();
    });

    it('re-entering the confirmed address only drops a pending change', async () => {
      const u = await signedIn();
      await elevate(u.agent, u.password);
      const other = newAddress();
      expect((await addEmail(u.agent, other)).body.outcome).toBe('sent');
      const res = await addEmail(u.agent, u.email!);
      expect(res.body).toMatchObject({ outcome: 'saved', me: { email: u.email, pendingEmail: null } });
      expect((await verify(tokenFrom((await mailsTo(other))[0]))).body.error?.code).toBe('auth.token_invalid');
    });

    it('lets a mistyped pending address be corrected, and only the newest link works', async () => {
      const u = await signedIn({ email: null });
      const [first, second] = [newAddress(), newAddress()];
      await addEmail(u.agent, first);
      const old = tokenFrom((await mailsTo(first))[0]);
      // With an address waiting the account is past the first access: correcting it asks who is there.
      const refused = await u.agent.post('/api/auth/email', { email: second });
      expect([refused.status, refused.body.error?.code]).toEqual([403, 'auth.reauth_required']);
      expect((await getUser(t.db, u.id)).pendingEmail).toBe(first);
      await elevate(u.agent, u.password);
      expect((await addEmail(u.agent, second)).status).toBe(200);
      expect((await verify(old)).body.error?.code).toBe('auth.token_invalid');
      expect((await verify(tokenFrom((await mailsTo(second))[0]))).status).toBe(200);
    });

    it('lets an admin correct and resend the address while 2FA setup is still pending', async () => {
      const admin = await signedIn({ role: 'admin', email: null });
      const [wrong, right] = [newAddress(), newAddress()];
      expect((await addEmail(admin.agent, wrong)).body.me).toMatchObject({ step: 'setup_2fa', pendingEmail: wrong });
      const fixed = await addEmail(admin.agent, right);
      expect(fixed.body).toMatchObject({ outcome: 'sent', me: { step: 'setup_2fa', pendingEmail: right } });
      expect((await admin.agent.post<AddEmailResponse>('/api/auth/email/resend')).body.outcome).toBe('sent');
      expect(await mailsTo(right)).toHaveLength(2);

      // An address that is already set stays protected: changing it needs a re-authentication.
      const set = await signedIn({ role: 'admin' });
      const refused = await set.agent.post('/api/auth/email', { email: newAddress() });
      expect([refused.status, refused.body.error?.code]).toEqual([403, 'auth.reauth_required']);
    });

    it('resends, expires and caps the confirmation links', async () => {
      const u = await signedIn({ email: null });
      const email = newAddress();
      await addEmail(u.agent, email);
      const first = tokenFrom((await mailsTo(email))[0]);
      const again = await u.agent.post<AddEmailResponse>('/api/auth/email/resend');
      expect(again.body.outcome).toBe('sent');
      const second = tokenFrom((await mailsTo(email))[1]);
      expect((await verify(first)).body.error?.code).toBe('auth.token_invalid');
      t.clock.advance(25 * HOUR);
      expect((await verify(second)).body.error?.code).toBe('auth.token_expired');

      for (let i = 0; i < 5; i++) expect((await u.agent.post('/api/auth/email/resend')).status).toBe(200);
      const limited = await u.agent.post('/api/auth/email/resend');
      expect([limited.status, limited.body.error?.code]).toEqual([429, 'auth.too_many_attempts']);
      await settle();
    });

    it('resend confirms an address saved while SMTP was off, and saves a pending one if it was turned off', async () => {
      const saved = await signedIn({ emailVerified: false });
      expect((await saved.agent.post<AddEmailResponse>('/api/auth/email/resend')).body.outcome).toBe('sent');
      await verify(tokenFrom((await mailsTo(saved.email!))[0]));
      expect((await getUser(t.db, saved.id)).emailVerifiedAt).not.toBeNull();
      // Nothing left to confirm.
      expect((await saved.agent.post<AddEmailResponse>('/api/auth/email/resend')).body.outcome).toBe('saved');

      const waiting = await signedIn({ email: null });
      const email = newAddress();
      await addEmail(waiting.agent, email);
      await smtp(false);
      const res = await waiting.agent.post<AddEmailResponse>('/api/auth/email/resend');
      expect(res.body).toMatchObject({ outcome: 'saved', me: { email, emailVerified: false, pendingEmail: null } });
    });

    it("answers like any other for somebody else's address, sends nothing, and never confirms it", async () => {
      const owner = await createUser(t.db);
      const u = await signedIn({ email: null });
      const res = await addEmail(u.agent, owner.email!);
      expect(res.body).toMatchObject({ outcome: 'sent', me: { step: 'done', pendingEmail: owner.email } });
      expect((await u.agent.post<AddEmailResponse>('/api/auth/email/resend')).body.outcome).toBe('sent');
      expect(await mailsTo(owner.email!)).toHaveLength(0);

      // Taken between the request and the click.
      const late = await signedIn({ email: null });
      const email = newAddress();
      await addEmail(late.agent, email);
      const token = tokenFrom((await mailsTo(email))[0]);
      await createUser(t.db, { email });
      const taken = await verify(token);
      expect([taken.status, taken.body.error?.code]).toEqual([409, 'auth.email_taken']);
    });
  });

  it('changes an address only after re-authentication; the old one works until the new one is confirmed', async () => {
    const u = await signedIn();
    const email = newAddress();
    const refused = await u.agent.post('/api/auth/email', { email });
    expect([refused.status, refused.body.error?.code]).toEqual([403, 'auth.reauth_required']);

    await elevate(u.agent, u.password);
    const oldReset = await resetToken(u.email!);
    const res = await addEmail(u.agent, email);
    expect(res.body).toMatchObject({ me: { email: u.email, emailVerified: true, pendingEmail: email } });
    expect((await t.agent().login(u.email!)).body.step).toBe('done');
    expect((await t.agent().login(email)).status).toBe(401);

    // Asking for the current address again drops the pending change.
    const kept = await addEmail(u.agent, u.email!);
    expect(kept.body).toMatchObject({ outcome: 'saved', me: { email: u.email, pendingEmail: null } });

    await addEmail(u.agent, email);
    await verify(tokenFrom((await mailsTo(email)).at(-1)));
    expect((await t.agent().login(email)).body.step).toBe('done');
    expect((await t.agent().login(u.email!)).status).toBe(401);
    // Links sent to the old address died with it.
    expect((await reset(oldReset)).body.error?.code).toBe('auth.token_invalid');
  });

  it('counts failed logins per account, whether named by username or email', async () => {
    const u = await createUser(t.db);
    for (let i = 0; i < 3; i++) await t.agent().login(u.username, 'wrong password 123');
    for (let i = 0; i < 2; i++) await t.agent().login(u.email!, 'wrong password 123');
    for (const id of [u.username, u.email!]) expect((await t.agent().login(id)).status).toBe(429);

    const ghost = `${'g'.repeat(230)}@example.test`;
    const a = t.agent();
    for (let i = 0; i < 5; i++) expect((await a.login(ghost, 'wrong password 123')).status).toBe(401);
    expect((await t.agent().login(ghost)).status).toBe(429);
  }, 20_000);

  describe('forgot password', () => {
    it('answers the same for everybody and writes only to an active account with a confirmed address', async () => {
      const ok = await createUser(t.db);
      const disabled = await createUser(t.db, { status: 'disabled' });
      const unverified = await createUser(t.db, { emailVerified: false });
      const none = await createUser(t.db, { email: null });
      await settle();
      const before = sent.length;
      const replies = [];
      for (const id of [ok.username, disabled.email!, unverified.email!, none.username, newAddress(), 'ghost']) {
        const res = await forgot(id);
        replies.push([res.status, res.body]);
      }
      expect(new Set(replies.map((r) => JSON.stringify(r)))).toEqual(new Set(['[200,{"ok":true}]']));
      await settle();
      expect(sent.slice(before).map((m) => m.to)).toEqual([ok.email]);
      expect(sent.at(-1)!.text).toContain('https://spuntino.test/reimposta-password#token=');
      const actions = await t.db.select().from(auditLog).where(eq(auditLog.action, 'auth.password_reset_requested'));
      expect(actions.map((a) => a.actorId)).toContain(ok.id);
      expect(actions.map((a) => a.actorId)).not.toContain(disabled.id);
    });

    it('sends nothing while SMTP is off', async () => {
      await smtp(false);
      const u = await createUser(t.db);
      expect((await forgot(u.email!)).status).toBe(200);
      expect(await mailsTo(u.email!)).toHaveLength(0);
    });

    it('stops sending after too many requests, per identifier and per address of the client', async () => {
      const u = await createUser(t.db);
      for (let i = 0; i < 7; i++) expect((await forgot(u.email!)).status).toBe(200);
      expect(await mailsTo(u.email!)).toHaveLength(5);

      const one = t.agent();
      for (let i = 0; i < 5; i++) await forgot(`ghost${i}`, one);
      const other = await createUser(t.db);
      expect((await forgot(other.email!, one)).status).toBe(200);
      expect(await mailsTo(other.email!)).toHaveLength(0);
    });

    it('only logs an SMTP failure', async () => {
      const u = await createUser(t.db);
      smtpFailure = 'connection refused';
      expect((await forgot(u.email!)).status).toBe(200);
      await settle();
      expect(t.logLines.join('')).toContain('invio email non riuscito');
    });
  });

  describe('reset password', () => {
    it('sets the password, signs out everywhere, clears the lock and still asks for 2FA', async () => {
      const u = await signedIn();
      const { secret } = await enableTotp(u.agent);
      expect(secret).toBeTruthy();
      for (let i = 0; i < 5; i++) await t.agent().login(u.username, 'wrong password 123');
      const token = await resetToken(u.email!);

      const res = await reset(token);
      expect(res.body).toEqual({ ok: true });
      expect(res.setCookies).toEqual([]);
      expect(await t.db.select().from(sessions).where(eq(sessions.userId, u.id))).toHaveLength(0);
      expect((await t.agent().login(u.username)).status).toBe(401);
      expect((await t.agent().login(u.email!, NEW_STRONG_PASSWORD)).body.step).toBe('totp');
      expect((await reset(token)).body.error?.code).toBe('auth.token_invalid');
      const actions = (await t.db.select().from(auditLog).where(eq(auditLog.actorId, u.id))).map((a) => a.action);
      expect(actions).toContain('auth.password_reset_email');
    }, 20_000); // about ten Argon2 hashes: slow under the full parallel run

    it('also ends the session of the browser that used the link', async () => {
      const u = await signedIn();
      const token = await resetToken(u.email!);
      const res = await u.agent.post('/api/auth/reset-password', { token, newPassword: NEW_STRONG_PASSWORD });
      expect(res.status).toBe(200);
      expect(u.agent.cookie).toBeNull();
    });

    it('refuses a weak password without burning the link', async () => {
      const u = await createUser(t.db);
      const token = await resetToken(u.email!);
      const weak = await reset(token, `${u.username}-${u.username}`);
      expect(weak.status).toBe(400);
      expect(weak.body.error?.fields).toEqual({ newPassword: 'auth.errors.password_contains_username' });
      expect((await reset(token)).status).toBe(200);
    });

    it('refuses expired, superseded and disabled-account links', async () => {
      const u = await createUser(t.db);
      const first = await resetToken(u.email!);
      const second = await resetToken(u.email!);
      expect((await reset(first)).body.error?.code).toBe('auth.token_invalid');
      t.clock.advance(31 * MIN);
      expect((await reset(second)).body.error?.code).toBe('auth.token_expired');

      const d = await createUser(t.db);
      const token = await resetToken(d.email!);
      await t.db.update(users).set({ status: 'disabled' }).where(eq(users.id, d.id));
      expect((await reset(token)).body.error?.code).toBe('auth.token_invalid');
    });

    it('is cancelled by a password change', async () => {
      const u = await signedIn();
      const token = await resetToken(u.email!);
      await u.agent.post('/api/auth/password', { currentPassword: STRONG_PASSWORD, newPassword: NEW_STRONG_PASSWORD });
      expect((await reset(token)).body.error?.code).toBe('auth.token_invalid');
    });

    describe('a confirmation link sent before a password change', () => {
      /** An account with a confirmed address and a link waiting for another one. */
      async function withPendingAddress() {
        const u = await signedIn();
        await elevate(u.agent, u.password);
        const pendingEmail = newAddress();
        await addEmail(u.agent, pendingEmail);
        return { ...u, pendingEmail, link: tokenFrom((await mailsTo(pendingEmail)).at(-1)) };
      }
      type Pending = Awaited<ReturnType<typeof withPendingAddress>>;

      const changes: [string, (u: Pending) => Promise<unknown>][] = [
        [
          'from the profile',
          (u) => u.agent.post('/api/auth/password', { currentPassword: u.password, newPassword: NEW_STRONG_PASSWORD }),
        ],
        ['through the reset email', async (u) => reset(await resetToken(u.email!))],
        [
          'by an admin',
          async (u) => {
            const admin = await loginAdmin(t);
            await elevate(admin.agent, admin.password, admin.secret);
            expect((await admin.agent.post(`/api/admin/users/${u.id}/reset-password`)).status).toBe(200);
          },
        ],
        ['from the command line', (u) => resetPassword(t.db, u.username, t.clock.now())],
      ];

      it.each(changes)(
        'dies with a change %s',
        async (_how, change) => {
          const u = await withPendingAddress();
          await change(u);

          const row = await getUser(t.db, u.id);
          expect(row).toMatchObject({ email: u.email, pendingEmail: null });
          const tokens = await t.db.select().from(emailTokens).where(eq(emailTokens.userId, u.id));
          expect(tokens.filter((x) => x.kind === 'verify_email').every((x) => x.usedAt !== null)).toBe(true);
          expect((await verify(u.link)).body.error?.code).toBe('auth.token_invalid');
          expect((await getUser(t.db, u.id)).email).toBe(u.email);
        },
        20_000,
      ); // many Argon2 hashes

      it('leaves the address an admin typed for a new user, through the forced first change', async () => {
        const admin = await loginAdmin(t);
        await elevate(admin.agent, admin.password, admin.secret);
        const username = uniqueName();
        const email = newAddress();
        const created = await admin.agent.post<{ temporaryPassword: string }>('/api/admin/users', {
          username,
          email,
          role: 'user',
        });
        const agent = t.agent();
        await agent.login(username, created.body.temporaryPassword);
        const changed = await agent.post('/api/auth/password', {
          currentPassword: created.body.temporaryPassword,
          newPassword: NEW_STRONG_PASSWORD,
        });
        expect(changed.body).toMatchObject({ step: 'done', me: { email } });
        expect((await agent.post('/api/auth/email/resend')).body).toMatchObject({ outcome: 'sent' });
        const link = tokenFrom((await mailsTo(email)).at(-1));
        expect((await verify(link)).status).toBe(200);
      }, 20_000); // many Argon2 hashes

      it('asks for an address again when the pending one was the only one', async () => {
        const u = await signedIn({ email: null });
        await addEmail(u.agent, newAddress());
        const res = await u.agent.post('/api/auth/password', {
          currentPassword: u.password,
          newPassword: NEW_STRONG_PASSWORD,
        });
        expect(res.body.step).toBe('add_email');
      }, 20_000); // many Argon2 hashes
    });

    it('purges old links with the daily maintenance', async () => {
      const u = await createUser(t.db);
      await resetToken(u.email!);
      const rows = () => t.db.select().from(emailTokens).where(eq(emailTokens.userId, u.id));
      await runMaintenance(t.db, t.clock.now());
      expect(await rows()).toHaveLength(1);
      await runMaintenance(t.db, new Date(t.clock.now().getTime() + 2 * DAY));
      expect(await rows()).toHaveLength(0);
    });
  });

  describe('administration', () => {
    const settings = {
      enabled: true,
      host: 'mail.example.test',
      port: 465,
      security: 'tls',
      username: 'mailer',
      password: SMTP_PASSWORD,
      fromAddress: 'Spuntino@Example.test',
    };

    it('stores the SMTP password encrypted and never returns it', async () => {
      await t.db.delete(emailSettings);
      const admin = await loginAdmin(t);
      const empty = await admin.agent.get<EmailSettingsDto>('/api/admin/settings/email');
      expect(empty.body).toMatchObject({
        enabled: false,
        configured: false,
        host: null,
        port: 587,
        passwordSet: false,
      });
      const locked = await admin.agent.put('/api/admin/settings/email', settings);
      expect(locked.body.error?.code).toBe('auth.reauth_required');

      await elevate(admin.agent, admin.password, admin.secret);
      const saved = await admin.agent.put<EmailSettingsDto>('/api/admin/settings/email', settings);
      expect(saved.body).toMatchObject({
        configured: true,
        username: 'mailer',
        passwordSet: true,
        fromAddress: 'spuntino@example.test',
        fromName: 'Spuntino',
      });
      expect(JSON.stringify(saved.body)).not.toContain(SMTP_PASSWORD);
      const stored = async () => (await t.db.select().from(emailSettings))[0]!.passwordEnc;
      const box = await stored();
      expect(box!.toString('latin1')).not.toContain(SMTP_PASSWORD);

      // Absent keeps it, a string replaces it, null removes it.
      const { password: _password, ...rest } = settings;
      await admin.agent.put('/api/admin/settings/email', { ...rest, port: 2525 });
      expect(await stored()).toEqual(box);
      await admin.agent.put('/api/admin/settings/email', { ...rest, password: 'another one' });
      expect(await stored()).not.toEqual(box);
      const removed = await admin.agent.put<EmailSettingsDto>('/api/admin/settings/email', {
        ...rest,
        password: null,
      });
      expect(removed.body.passwordSet).toBe(false);
      expect(await stored()).toBeNull();

      // Another server never receives the saved password: it must be typed again (or removed).
      await admin.agent.put('/api/admin/settings/email', settings);
      const other = { ...rest, host: 'mail.other.test' };
      const moved = await admin.agent.put('/api/admin/settings/email', other);
      expect(moved.status).toBe(400);
      expect(moved.body.error?.fields).toEqual({ password: 'admin.email.errors.password_again' });
      expect((await t.db.select().from(emailSettings))[0]!.host).toBe(settings.host);
      const sameHost = { ...rest, host: settings.host.toUpperCase() };
      expect((await admin.agent.put('/api/admin/settings/email', sameHost)).status).toBe(200);
      expect((await admin.agent.put('/api/admin/settings/email', { ...other, password: 'x' })).status).toBe(200);

      const invalid = await admin.agent.put('/api/admin/settings/email', { ...rest, host: 'not a host' });
      expect(invalid.body.error?.fields).toEqual({ host: 'admin.email.errors.host_invalid' });
      const audit = await t.db.select().from(auditLog).where(eq(auditLog.action, 'email.configured'));
      expect(audit.length).toBeGreaterThanOrEqual(3);
      expect(JSON.stringify(audit)).not.toContain(SMTP_PASSWORD);
      expect(t.logLines.join('')).not.toContain(SMTP_PASSWORD);

      expect((await (await signedIn()).agent.get('/api/admin/settings/email')).status).toBe(403);
    });

    it('changing the settings and sending the test need an admin who has just re-authenticated', async () => {
      await t.db.delete(emailSettings);
      const writes = (agent: Agent) =>
        [
          () => agent.put('/api/admin/settings/email', settings),
          () => agent.post('/api/admin/settings/email/test', { to: 'a@example.test' }),
        ] as const;
      const codes = async (agent: Agent) => {
        const got: unknown[] = [];
        for (const send of writes(agent)) {
          const res = await send();
          got.push([res.status, res.body.error?.code]);
        }
        return got;
      };
      const before = sent.length;

      // Re-authenticating does not make a plain user an admin.
      const user = await signedIn();
      await elevate(user.agent, user.password);
      expect(await codes(user.agent)).toEqual([
        [403, 'auth.forbidden'],
        [403, 'auth.forbidden'],
      ]);
      const admin = await loginAdmin(t);
      expect(await codes(admin.agent)).toEqual([
        [403, 'auth.reauth_required'],
        [403, 'auth.reauth_required'],
      ]);

      await settle();
      expect(await t.db.select().from(emailSettings)).toHaveLength(0);
      expect(sent).toHaveLength(before);
    });

    it('sends a test email with the saved settings, even while disabled, and reports SMTP errors', async () => {
      await t.db.delete(emailSettings);
      const admin = await loginAdmin(t);
      await elevate(admin.agent, admin.password, admin.secret);
      const test = (to: string) => admin.agent.post('/api/admin/settings/email/test', { to });
      const unset = await test('a@example.test');
      expect(unset.body.error?.fields).toEqual({ host: 'admin.email.errors.host_required' });

      await admin.agent.put('/api/admin/settings/email', { ...settings, enabled: false });
      const to = newAddress();
      expect((await test(to)).body).toEqual({ ok: true });
      expect((await mailsTo(to))[0]!.subject).toBe('Email di prova da Spuntino');
      expect(smtpOptions.at(-1)).toMatchObject({
        host: 'mail.example.test',
        secure: true,
        auth: { user: 'mailer', pass: SMTP_PASSWORD },
      });

      smtpFailure = `535 bad credentials for mailer (${SMTP_PASSWORD})`;
      const failed = await test(to);
      // Never 502 or 504: Cloudflare would replace the answer, reason included.
      expect(failed.status).toBe(422);
      expect(failed.body.error).toMatchObject({
        code: 'email.send_failed',
        detail: '535 bad credentials for *** (***)',
      });
      expect(JSON.stringify(failed.body)).not.toContain(SMTP_PASSWORD);
      const audit = await t.db.select().from(auditLog).where(eq(auditLog.action, 'email.test_sent'));
      expect(audit.map((a) => a.result)).toEqual(expect.arrayContaining(['ok', 'error']));
    });

    it('creates users with an optional address and lists it', async () => {
      const admin = await loginAdmin(t);
      await elevate(admin.agent, admin.password, admin.secret);
      const email = newAddress();
      const create = (body: object) =>
        admin.agent.post<{ user: AdminUserDto; temporaryPassword: string; error?: { code: string } }>(
          '/api/admin/users',
          { role: 'user', ...body },
        );
      const made = await create({ username: uniqueName(), email });
      expect(made.body.user).toMatchObject({ email, emailVerified: false });
      const login = await t.agent().login(email, made.body.temporaryPassword);
      expect(login.body.step).toBe('change_password');

      const taken = await create({ username: uniqueName(), email: email.toUpperCase() });
      expect([taken.status, taken.body.error?.code]).toEqual([409, 'auth.email_taken']);
      const bare = await create({ username: uniqueName() });
      expect(bare.body.user).toMatchObject({ email: null, emailVerified: false });
    }, 20_000);

    it('includes the address in the data export', async () => {
      const u = await signedIn();
      const res = await u.agent.get<{ account: Record<string, unknown> }>('/api/profile/export');
      expect(res.body.account).toMatchObject({ email: u.email, emailVerified: true });
    });
  });
});
