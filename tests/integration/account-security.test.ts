import { and, eq, like } from 'drizzle-orm';
import type { AddEmailResponse } from '@shared/auth';
import type { AdminUserDto } from '@shared/admin';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createAdmin, resetPassword } from '../../src/server/auth/users';
import { auditLog, authThrottle, emailSettings, userPreferences, users } from '../../src/server/db/schema';
import type { MailTransportFactory, OutgoingMail } from '../../src/server/email/mailer';
import { notifyPasswordReset } from '../../src/cli/password-notice';
import { elevate, loginAdmin } from './helpers/api';
import {
  DAY,
  NEW_STRONG_PASSWORD,
  SECRET_KEY,
  STRONG_PASSWORD,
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

/** Its own database: the SMTP settings are one global row. */
describe.skipIf(!testDatabaseUrl)('account security: notices by email, temporary passwords, recovery codes', () => {
  let database: Awaited<ReturnType<typeof setupAuthDatabase>>;
  let t: TestApp;
  const sent: OutgoingMail[] = [];
  const pending: Promise<void>[] = [];
  let smtpFails = false;

  const transport: MailTransportFactory = () => ({
    async sendMail(mail) {
      if (smtpFails) throw new Error('smtp down');
      sent.push(mail);
    },
    close() {},
  });
  const settle = async () => {
    await Promise.all(pending.splice(0));
  };
  const subjectsTo = async (to: string) => {
    await settle();
    return sent.filter((m) => m.to === to).map((m) => m.subject);
  };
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
    return { ...u, email: u.email!, agent };
  }
  const changePassword = (agent: Agent, currentPassword = STRONG_PASSWORD) =>
    agent.post('/api/auth/password', { currentPassword, newPassword: NEW_STRONG_PASSWORD });
  async function elevatedAdmin() {
    const admin = await loginAdmin(t);
    await elevate(admin.agent, admin.password, admin.secret);
    return admin;
  }
  const expire = (id: string) =>
    t.db
      .update(users)
      .set({ mustChangePassword: true, temporaryPasswordExpiresAt: new Date(t.clock.now().getTime() - 1000) })
      .where(eq(users.id, id));
  const expiryOf = async (id: string) => (await getUser(t.db, id)).temporaryPasswordExpiresAt;
  const inDays = (days: number) => new Date(t.clock.now().getTime() + days * DAY);

  beforeAll(async () => {
    database = await setupAuthDatabase(2, 'account_security');
    t = makeTestApp(database.db, { mailTransport: transport, onBackgroundMail: (task) => void pending.push(task) });
  }, 60_000);
  beforeEach(async () => {
    await settle();
    smtpFails = false;
    await smtp(true);
    await t.db.delete(authThrottle).where(like(authThrottle.key, '%'));
  });
  afterAll(async () => {
    await settle();
    await database?.close();
  });

  describe('security emails', { timeout: 60_000 }, () => {
    it('tells the owner about a password change, in their language', async () => {
      const italian = await signedIn();
      const english = await signedIn();
      await t.db.insert(userPreferences).values({ userId: english.id, locale: 'en' });
      expect((await changePassword(italian.agent)).status).toBe(200);
      expect((await changePassword(english.agent)).status).toBe(200);
      expect(await subjectsTo(italian.email)).toEqual(['La password di Spuntino è cambiata']);
      expect(await subjectsTo(english.email)).toEqual(['Your Spuntino password was changed']);
      const text = sent.find((m) => m.to === english.email)!.text;
      expect(text).toContain(`When: `);
      expect(text).not.toContain(NEW_STRONG_PASSWORD);
    });

    it('says nothing for the forced first change, to an unverified address or with email off', async () => {
      const first = await signedIn({ mustChangePassword: true });
      const unverified = await signedIn({ emailVerified: false });
      expect((await changePassword(first.agent)).status).toBe(200);
      expect((await changePassword(unverified.agent)).status).toBe(200);
      await smtp(false);
      const off = await signedIn();
      expect((await changePassword(off.agent)).status).toBe(200);
      for (const u of [first, unverified, off]) expect(await subjectsTo(u.email)).toEqual([]);
    });

    it('does not fail the change when the message cannot be sent', async () => {
      smtpFails = true;
      const u = await signedIn();
      expect((await changePassword(u.agent)).status).toBe(200);
      expect(await subjectsTo(u.email)).toEqual([]);
    });

    it('tells the owner about a reset with the email link', async () => {
      const u = await createUser(t.db);
      await t.agent().post('/api/auth/forgot-password', { identifier: u.email });
      await settle();
      const token = /#token=([A-Za-z0-9_-]+)/.exec(sent.find((m) => m.to === u.email)!.text)![1]!;
      const res = await t.agent().post('/api/auth/reset-password', { token, newPassword: NEW_STRONG_PASSWORD });
      expect(res.status).toBe(200);
      expect((await subjectsTo(u.email!)).at(-1)).toBe('La password di Spuntino è cambiata');
    });

    it('tells the owner about the resets an admin makes', async () => {
      const admin = await elevatedAdmin();
      const u = await signedIn();
      await enableTotp(u.agent);
      await settle();
      sent.length = 0;
      expect((await admin.agent.post(`/api/admin/users/${u.id}/reset-password`)).status).toBe(200);
      const reset2fa = await admin.agent.post(`/api/admin/users/${u.id}/reset-2fa`, { reason: 'telefono perso' });
      expect(reset2fa.status).toBe(200);
      expect((await subjectsTo(u.email)).sort()).toEqual([
        'Un amministratore ha reimpostato la tua password di Spuntino',
        'Un amministratore ha reimpostato la verifica di Spuntino',
      ]);
      // Nothing to tell when there was no second step to remove.
      sent.length = 0;
      await admin.agent.post(`/api/admin/users/${u.id}/reset-2fa`, { reason: 'telefono perso' });
      expect(await subjectsTo(u.email)).toEqual([]);
    });

    it('tells the owner when two-step verification is turned on, moved to another phone and off', async () => {
      const u = await signedIn();
      const { secret } = await enableTotp(u.agent);
      expect(await subjectsTo(u.email)).toEqual(['Verifica in due passaggi attivata su Spuntino']);
      sent.length = 0;
      await elevate(u.agent, u.password, secret);
      expect((await u.agent.post('/api/auth/2fa/replace')).status).toBe(204);
      expect(await subjectsTo(u.email)).toEqual(['Cambio del telefono per la verifica di Spuntino']);
      const again = (await u.agent.post('/api/auth/2fa/setup')).body.secret!;
      await u.agent.post('/api/auth/2fa/confirm', { code: codeFor(again, t.clock.now()) });
      await settle();
      sent.length = 0;
      await elevate(u.agent, u.password, again);
      expect((await u.agent.post('/api/auth/2fa/disable')).status).toBe(204);
      expect(await subjectsTo(u.email)).toEqual(['Verifica in due passaggi disattivata su Spuntino']);
    });

    it('tells both addresses when a confirmed one is replaced, and nobody for the first one', async () => {
      const confirm = async (agent: Agent, email: string) => {
        expect((await agent.post<AddEmailResponse>('/api/auth/email', { email })).status).toBe(200);
        await settle();
        const token = /#token=([A-Za-z0-9_-]+)/.exec(sent.find((m) => m.to === email)!.text)![1]!;
        expect((await t.agent().post('/api/auth/verify-email', { token })).status).toBe(200);
        await settle();
      };
      const u = await signedIn();
      await elevate(u.agent, u.password);
      const next = newAddress();
      await confirm(u.agent, next);
      expect(await subjectsTo(u.email)).toEqual(['L’email del tuo account Spuntino è cambiata']);
      expect((await subjectsTo(next)).at(-1)).toBe('Nuova email per il tuo account Spuntino');
      const old = sent.find((m) => m.to === u.email)!;
      expect(old.text + old.html).not.toContain(next);

      const fresh = await createUser(t.db, { email: null });
      const agent = t.agent();
      await agent.login(fresh.username);
      const first = newAddress();
      await confirm(agent, first);
      // Only the confirmation link.
      expect(await subjectsTo(first)).toEqual(['Conferma la tua email per Spuntino']);
    });

    it('lets the command line send the reset notice, when it has the server configuration', async () => {
      const u = await createUser(t.db);
      const env = {
        APP_BASE_URL: 'https://spuntino.test',
        DATABASE_URL: 'postgres://unused/x',
        APP_SECRET_KEY: SECRET_KEY,
      };
      expect(await notifyPasswordReset(t.db, u.id, { env, transport })).toBe('done');
      expect(await subjectsTo(u.email!)).toEqual(['Un amministratore ha reimpostato la tua password di Spuntino']);
      expect(await notifyPasswordReset(t.db, u.id, { env: {}, transport })).toBe('skipped');
      expect(await notifyPasswordReset(t.db, u.id, { env: { ...env, APP_SECRET_KEY: '' }, transport })).toBe('skipped');
      smtpFails = true;
      expect(await notifyPasswordReset(t.db, u.id, { env, transport })).toBe('failed');
    });
  });

  describe('temporary passwords', { timeout: 60_000 }, () => {
    it('lasts seven days wherever it is created', async () => {
      const cli = await createAdmin(t.db, uniqueName(), t.clock.now());
      expect(await expiryOf(cli.id)).toEqual(inDays(7));
      const plain = await createUser(t.db);
      await resetPassword(t.db, plain.username, t.clock.now());
      expect(await expiryOf(plain.id)).toEqual(inDays(7));

      const admin = await elevatedAdmin();
      const created = await admin.agent.post<{ user: AdminUserDto }>('/api/admin/users', {
        username: uniqueName(),
        role: 'user',
      });
      expect(await expiryOf(created.body.user.id)).toEqual(inDays(7));
      expect(created.body.user.temporaryPasswordExpired).toBe(false);
      const other = await createUser(t.db);
      await admin.agent.post(`/api/admin/users/${other.id}/reset-password`);
      expect(await expiryOf(other.id)).toEqual(inDays(7));
    });

    it('is refused once expired, only to who knows it', async () => {
      const u = await createUser(t.db);
      await expire(u.id);
      const agent = t.agent();
      const wrong = await agent.login(u.username, 'not-the-password-at-all');
      expect([wrong.status, wrong.body.error?.code]).toEqual([401, 'auth.invalid_credentials']);
      const res = await agent.login(u.username);
      expect([res.status, res.body.error?.code]).toEqual([403, 'auth.temporary_password_expired']);
      expect(res.setCookies).toEqual([]);
      const entries = await t.db
        .select()
        .from(auditLog)
        .where(and(eq(auditLog.targetId, u.id), eq(auditLog.action, 'auth.login')));
      expect(entries.map((e) => [e.result, e.metadata])).toContainEqual([
        'denied',
        { reason: 'temporary_password_expired' },
      ]);
      const admin = await elevatedAdmin();
      const dto = await admin.agent.get<AdminUserDto>(`/api/admin/users/${u.id}`);
      expect(dto.body.temporaryPasswordExpired).toBe(true);

      await t.db.update(users).set({ status: 'disabled' }).where(eq(users.id, u.id));
      expect((await agent.login(u.username)).body.error?.code).toBe('auth.invalid_credentials');
    });

    it('asks for no second step either, and never expires without a date', async () => {
      const u = await signedIn();
      await enableTotp(u.agent);
      await expire(u.id);
      const res = await t.agent().login(u.username);
      expect([res.status, res.body.step]).toEqual([403, undefined]);

      const old = await createUser(t.db, { mustChangePassword: true });
      expect((await t.agent().login(old.username)).body.step).toBe('change_password');
    });

    it('lets a session opened in time finish, and the date goes with the password', async () => {
      const u = await createUser(t.db);
      await expire(u.id);
      await t.db
        .update(users)
        .set({ temporaryPasswordExpiresAt: inDays(1) })
        .where(eq(users.id, u.id));
      const agent = t.agent();
      expect((await agent.login(u.username)).body.step).toBe('change_password');
      await expire(u.id);
      expect((await changePassword(agent)).status).toBe(200);
      expect(await expiryOf(u.id)).toBeNull();
    });

    it('loses the date with a reset by email link', async () => {
      const u = await createUser(t.db);
      await expire(u.id);
      await t.agent().post('/api/auth/forgot-password', { identifier: u.email });
      await settle();
      const token = /#token=([A-Za-z0-9_-]+)/.exec(sent.find((m) => m.to === u.email)!.text)![1]!;
      await t.agent().post('/api/auth/reset-password', { token, newPassword: NEW_STRONG_PASSWORD });
      expect(await expiryOf(u.id)).toBeNull();
    });
  });

  describe('recovery codes left', { timeout: 60_000 }, () => {
    it('counts the unused ones, only with two-step verification on', async () => {
      const u = await signedIn();
      expect((await u.agent.get('/api/auth/me')).body).not.toHaveProperty('recoveryCodesLeft');
      const { recoveryCodes, secret } = await enableTotp(u.agent);
      expect((await u.agent.get('/api/auth/me')).body).toMatchObject({ recoveryCodesLeft: 10 });

      const other = t.agent();
      expect((await other.login(u.username)).body.me ?? {}).not.toHaveProperty('recoveryCodesLeft');
      expect((await other.get('/api/auth/me')).body).not.toHaveProperty('recoveryCodesLeft');
      const second = await other.post('/api/auth/2fa', { recoveryCode: recoveryCodes[0] });
      expect(second.body.me).toMatchObject({ recoveryCodesLeft: 9 });
      const reauth = await other.post('/api/auth/reauth', { password: u.password, recoveryCode: recoveryCodes[1] });
      expect(reauth.body).toMatchObject({ recoveryCodesLeft: 8 });

      await elevate(u.agent, u.password, secret);
      await u.agent.post('/api/auth/2fa/recovery-codes');
      expect((await u.agent.get('/api/auth/me')).body).toMatchObject({ recoveryCodesLeft: 10 });
    });
  });
});
