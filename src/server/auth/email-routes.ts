import { and, eq, ne } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import {
  addEmailRequest,
  forgotPasswordRequest,
  isEmailIdentifier,
  normalizeEmail,
  normalizeUsername,
  resetPasswordRequest,
  verifyEmailRequest,
  type AddEmailResponse,
  type Me,
  type PublicAuthConfig,
} from '../../shared/auth';
import { audit, type AuditAction } from '../audit/audit';
import { assertElevated } from '../authz/middleware';
import { users } from '../db/schema';
import type { EmailService } from '../email/service';
import { consumeToken, findToken, invalidateTokens } from '../email/tokens';
import type { AppEnv } from '../http/env';
import { ApiException, dbErrorCode } from '../http/errors';
import { parseBody } from '../http/validate';
import { clearSessionCookie, readToken, requestInfo, type AuthDeps } from './context';
import { buildMe } from './me';
import { checkPasswordPolicy } from './password-policy';
import { hashPassword } from './password';
import { deleteAllSessions, loadSession } from './sessions';
import { keys, reserveAttempts, resetKey } from './throttle';
import type { AuthState } from './types';

/** Email address of the account, confirmation links and password reset by email. */
export function createEmailRoutes(deps: AuthDeps, mail: EmailService) {
  const { db, config, now } = deps;
  const r = new Hono<AppEnv>();

  const need = (state: AuthState | null): AuthState => {
    if (!state) throw new ApiException(401, 'auth.unauthenticated');
    return state;
  };
  const log = (action: AuditAction, userId: string, prefix: string | null, metadata?: Record<string, unknown>) =>
    audit(db, {
      actorId: userId,
      action,
      targetType: 'user',
      targetId: userId,
      ipPrefix: prefix,
      metadata: metadata ?? null,
      at: now(),
    });

  const account = async (id: string) => {
    const [user] = await db.select().from(users).where(eq(users.id, id));
    if (!user) throw new ApiException(401, 'auth.unauthenticated');
    return user;
  };
  const takenByAnother = async (email: string, userId: string) =>
    (
      await db
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.email, email), ne(users.id, userId)))
    ).length > 0;

  /** A unique violation here can only be the address: someone else saved it in the meantime. */
  const orEmailTaken = async <T>(write: Promise<T>): Promise<T> => {
    try {
      return await write;
    } catch (err) {
      if (dbErrorCode(err) === '23505') throw new ApiException(409, 'auth.email_taken');
      throw err;
    }
  };

  /** Fresh state of this request's session (the step may have just changed). */
  async function currentMe(c: Context<AppEnv>, emailEnabled: boolean): Promise<Me | null> {
    const token = readToken(c, config);
    const state = token ? await loadSession(db, token, now()) : null;
    return state ? buildMe(db, state, { now: now(), reminder: false, emailEnabled }) : null;
  }

  /** Caps the emails one account can cause (the address is chosen freely by its user). */
  async function countSend(userId: string): Promise<void> {
    // Every send counts, so the reservation is never given back.
    const reservation = await reserveAttempts(db, [keys.emailSend(userId)], now());
    if (!reservation.ok) {
      throw new ApiException(429, 'auth.too_many_attempts', { retryAfter: reservation.retryAfter });
    }
  }

  /**
   * With SMTP on: the address waits as pendingEmail for its link. An address of somebody else gets the
   * same answer and no message, so the form does not tell which addresses are registered.
   */
  async function sendVerification(userId: string, email: string): Promise<void> {
    await db.update(users).set({ pendingEmail: email }).where(eq(users.id, userId));
    await invalidateTokens(db, userId, 'verify_email', now());
    if (!(await takenByAnother(email, userId))) mail.background(() => mail.sendLink('verify_email', userId, email));
  }

  /** Without SMTP there is nothing to confirm with: the address is saved at once, unverified. */
  async function saveUnverified(userId: string, email: string): Promise<void> {
    if (await takenByAnother(email, userId)) throw new ApiException(409, 'auth.email_taken');
    await orEmailTaken(
      db.update(users).set({ email, emailVerifiedAt: null, pendingEmail: null }).where(eq(users.id, userId)),
    );
    await invalidateTokens(db, userId, 'verify_email', now());
    await invalidateTokens(db, userId, 'reset_password', now());
  }

  r.get('/config', async (c) => c.json<PublicAuthConfig>({ passwordResetByEmail: await mail.enabled() }));

  r.post('/email', async (c) => {
    const auth = need(c.get('auth'));
    const { email } = await parseBody(c, addEmailRequest);
    const user = await account(auth.user.id);
    // The address takes over the account's recovery: ask who is there again. Only the first access goes without:
    // no address at all yet, or an admin correcting the pending one before the 2FA setup (no re-authentication there).
    if (user.email !== null || auth.step === 'done') assertElevated(auth, now());
    const enabled = await mail.enabled();
    let outcome: AddEmailResponse['outcome'] = enabled ? 'sent' : 'saved';
    if (email === user.email && (user.emailVerifiedAt !== null || !enabled)) {
      // Already the address of the account: only a pending change is dropped.
      await db.update(users).set({ pendingEmail: null }).where(eq(users.id, user.id));
      await invalidateTokens(db, user.id, 'verify_email', now());
      outcome = 'saved';
    } else if (enabled) {
      await countSend(user.id);
      await sendVerification(user.id, email);
    } else {
      await saveUnverified(user.id, email);
    }
    await log('auth.email_added', user.id, requestInfo(c, config).prefix, { outcome });
    const me = await currentMe(c, enabled);
    return c.json<AddEmailResponse>({ outcome, me: me! });
  });

  r.post('/email/resend', async (c) => {
    const auth = need(c.get('auth'));
    const user = await account(auth.user.id);
    const enabled = await mail.enabled();
    const target = user.pendingEmail ?? (user.emailVerifiedAt === null ? user.email : null);
    let outcome: AddEmailResponse['outcome'] = 'saved';
    if (target !== null && enabled) {
      await countSend(user.id);
      await sendVerification(user.id, target);
      outcome = 'sent';
    } else if (user.pendingEmail !== null) {
      // SMTP was turned off while the address was waiting.
      await saveUnverified(user.id, user.pendingEmail);
    }
    const me = await currentMe(c, enabled);
    return c.json<AddEmailResponse>({ outcome, me: me! });
  });

  r.post('/verify-email', async (c) => {
    const { token } = await parseBody(c, verifyEmailRequest);
    const t = now();
    const found = await findToken(db, token, 'verify_email', t);
    if (!found.ok) throw new ApiException(400, found.code);
    const { row } = found;
    const [user] = await db.select().from(users).where(eq(users.id, row.userId));
    if (!user || user.status !== 'active' || user.pendingEmail !== row.email) {
      throw new ApiException(400, 'auth.token_invalid');
    }
    if (await takenByAnother(row.email, user.id)) throw new ApiException(409, 'auth.email_taken');
    await orEmailTaken(
      db.transaction(async (tx) => {
        if (!(await consumeToken(tx, row.id, t))) throw new ApiException(400, 'auth.token_invalid');
        await tx
          .update(users)
          .set({ email: row.email, emailVerifiedAt: t, pendingEmail: null })
          .where(eq(users.id, user.id));
        // Links sent to the previous address stop working.
        await invalidateTokens(tx, user.id, 'reset_password', t);
      }),
    );
    await log('auth.email_verified', user.id, requestInfo(c, config).prefix);
    // A confirmed address was replaced: both are told (the first address of an account is not news).
    if (user.email !== null && user.emailVerifiedAt !== null && user.email !== row.email) {
      mail.securityNotice('email_changed_old', user.id, user.email);
      mail.securityNotice('email_changed_new', user.id, row.email);
    }
    // Only the account's own browser gets its profile back.
    const me = c.get('auth')?.user.id === user.id ? await currentMe(c, await mail.enabled()) : null;
    return c.json<{ ok: true; me?: Me }>({ ok: true, ...(me ? { me } : {}) });
  });

  r.post('/forgot-password', async (c) => {
    const body = await parseBody(c, forgotPasswordRequest);
    const info = requestInfo(c, config);
    const byEmail = isEmailIdentifier(body.identifier);
    const identifier = byEmail ? normalizeEmail(body.identifier) : normalizeUsername(body.identifier);
    const limitKeys = [...(info.prefix ? [keys.forgotIp(info.prefix)] : []), keys.forgotIdentifier(identifier)];
    // Over the limit the answer stays the same: nothing is sent.
    if ((await reserveAttempts(db, limitKeys, now())).ok) {
      // Everything that depends on the account happens after the answer, so its timing says nothing.
      mail.background(async () => {
        if (!(await mail.enabled())) return;
        const [user] = await db
          .select()
          .from(users)
          .where(eq(byEmail ? users.email : users.username, identifier));
        if (!user || user.status !== 'active' || !user.email || !user.emailVerifiedAt) return;
        await log('auth.password_reset_requested', user.id, info.prefix);
        await mail.sendLink('reset_password', user.id, user.email);
      });
    }
    return c.json({ ok: true });
  });

  r.post('/reset-password', async (c) => {
    const body = await parseBody(c, resetPasswordRequest);
    const found = await findToken(db, body.token, 'reset_password', now());
    if (!found.ok) throw new ApiException(400, found.code);
    const { row } = found;
    const [user] = await db.select().from(users).where(eq(users.id, row.userId));
    if (!user || user.status !== 'active' || user.email !== row.email || !user.emailVerifiedAt) {
      throw new ApiException(400, 'auth.token_invalid');
    }
    // A refused password does not burn the link.
    const problem = await checkPasswordPolicy({
      password: body.newPassword,
      username: user.username,
      hibpFetch: deps.hibpFetch,
      logger: deps.logger,
    });
    if (problem) throw new ApiException(400, 'validation', { fields: { newPassword: problem } });

    const passwordHash = await hashPassword(body.newPassword);
    const t = now();
    await db.transaction(async (tx) => {
      if (!(await consumeToken(tx, row.id, t))) throw new ApiException(400, 'auth.token_invalid');
      await tx
        .update(users)
        .set({
          passwordHash,
          passwordChangedAt: t,
          mustChangePassword: false,
          temporaryPasswordExpiresAt: null,
          pendingEmail: null,
        })
        .where(eq(users.id, user.id));
      // Signed out everywhere; no session is created, so 2FA is still asked at the next login.
      await deleteAllSessions(tx, user.id);
      await invalidateTokens(tx, user.id, 'reset_password', t);
      await invalidateTokens(tx, user.id, 'verify_email', t);
    });
    await resetKey(db, keys.loginUser(user.id));
    if (c.get('auth')?.user.id === user.id) clearSessionCookie(c, config);
    await log('auth.password_reset_email', user.id, requestInfo(c, config).prefix);
    mail.securityNotice('password_changed', user.id);
    return c.json({ ok: true });
  });

  return r;
}
