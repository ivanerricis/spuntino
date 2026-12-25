import { absoluteUrl } from '../config';
import { and, eq, gt, isNotNull, isNull, lt, or } from 'drizzle-orm';
import { Hono } from 'hono';
import QRCode from 'qrcode';
import { z } from 'zod';
import {
  changePasswordRequest,
  confirmTotpRequest,
  isEmailIdentifier,
  localeRequest,
  loginRequest,
  normalizeEmail,
  normalizeUsername,
  reauthRequest,
  recoveryCodeSchema,
  totpCodeSchema,
  type AuthStateResponse,
  type Me,
  type RecoveryCodesResponse,
  type SessionsResponse,
  type TotpSetupResponse,
} from '@shared/auth';
import { audit, type AuditAction } from '../audit/audit';
import { assertElevated } from '../authz/middleware';
import { recoveryCodes, sessions, totpCredentials, userPreferences, users } from '../db/schema';
import type { EmailService } from '../email/service';
import { invalidateTokens } from '../email/tokens';
import type { AppEnv } from '../http/env';
import { ApiException } from '../http/errors';
import { parseBody } from '../http/validate';
import { base32Decode, base32Encode, groupBy4 } from './base32';
import {
  ELEVATION_MS,
  MAX_TOTP_ATTEMPTS_PER_CHALLENGE,
  THROTTLE_MAX_FAILURES,
  UNKNOWN_LOGIN_AUDIT_MAX,
} from './constants';
import { clearSessionCookie, readToken, requestInfo, writeSessionCookie, type AuthDeps } from './context';
import { checkPasswordPolicy } from './password-policy';
import { hashPassword, needsRehash, verifyDummy, verifyPassword } from './password';
import { buildMe } from './me';
import { consumeRecoveryCode, newRecoveryCodes, saveRecoveryCodes } from './recovery-codes';
import { decrypt, encrypt } from './secret-box';
import { createSession, deleteOtherSessions, deleteSession, hashToken, loadSession, rotateSession } from './sessions';
import { keys, refundAttempt, reserveAttempt, reserveAttempts, resetKey } from './throttle';
import { generateTotpSecret, otpauthUri, verifyTotp } from './totp';
import type { AuthState } from './types';

const twoFactorCode = z.strictObject({ code: totpCodeSchema });
const twoFactorRecovery = z.strictObject({ recoveryCode: recoveryCodeSchema });

export function createAuthRoutes(deps: AuthDeps, mail: EmailService) {
  const { db, config, now, secretKey } = deps;
  const r = new Hono<AppEnv>();

  const need = (state: AuthState | null): AuthState => {
    if (!state) throw new ApiException(401, 'auth.unauthenticated');
    return state;
  };

  /** Loads the state again after a rotation so the response carries the new step. */
  async function stateResponse(token: string, reminder = false): Promise<AuthStateResponse> {
    const state = await loadSession(db, token, now());
    if (!state) throw new ApiException(401, 'auth.unauthenticated');
    return { step: state.step, me: await me(state, reminder) };
  }

  const me = async (state: AuthState, reminder: boolean): Promise<Me> =>
    buildMe(db, state, { now: now(), reminder, emailEnabled: await mail.enabled() });

  /** Counts the attempt before anything is verified (see throttle.ts); refuses it when a key is locked. */
  async function reserve(lockKeys: string[]) {
    const reservation = await reserveAttempts(db, lockKeys, now());
    if (reservation.ok) return reservation.attempts;
    throw new ApiException(429, 'auth.too_many_attempts', { retryAfter: reservation.retryAfter });
  }

  /**
   * Call after a FAILED attempt: writes one entry when it is the one that locked a key.
   * Refused requests write nothing, so a locked client cannot fill the log.
   */
  async function noteLock(
    attempts: Map<string, number>,
    entry: { actorId: string | null; userId: string | null; prefix: string | null; scope: string },
  ) {
    if (![...attempts.values()].some((n) => n >= THROTTLE_MAX_FAILURES)) return;
    await audit(db, {
      actorId: entry.actorId,
      action: 'auth.login_locked',
      targetType: entry.userId ? 'user' : null,
      targetId: entry.userId,
      ipPrefix: entry.prefix,
      result: 'denied',
      metadata: { scope: entry.scope },
      at: now(),
    });
  }

  /** Row lock on the account, taken first by the 2FA writes (then credentials and codes, then sessions). */
  const lockUser = (tx: Pick<typeof db, 'select'>, userId: string) =>
    tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for('no key update');

  /** Checks a TOTP code and, when valid, stores its step so it cannot be replayed. */
  async function checkTotp(userId: string, code: string): Promise<boolean> {
    const [cred] = await db.select().from(totpCredentials).where(eq(totpCredentials.userId, userId));
    if (!cred) return false;
    const secret = base32Decode(decrypt(secretKey, cred.secretEnc));
    const step = verifyTotp(secret, code, now(), cred.lastUsedStep);
    if (step === null) return false;
    const updated = await db
      .update(totpCredentials)
      .set({ lastUsedStep: step })
      .where(
        and(
          eq(totpCredentials.userId, userId),
          or(isNull(totpCredentials.lastUsedStep), lt(totpCredentials.lastUsedStep, step)),
        ),
      )
      .returning({ userId: totpCredentials.userId });
    return updated.length === 1;
  }

  const log = (
    c: Parameters<typeof requestInfo>[0],
    actorId: string | null,
    action: AuditAction,
    extra: { result?: 'ok' | 'denied'; targetId?: string | null; metadata?: Record<string, unknown> } = {},
  ) =>
    audit(db, {
      actorId,
      action,
      targetType: 'user',
      targetId: extra.targetId ?? actorId,
      ipPrefix: requestInfo(c, config).prefix,
      result: extra.result ?? 'ok',
      metadata: extra.metadata ?? null,
      at: now(),
    });

  // ─── POST /login ──────────────────────────────────────────────────────────
  r.post('/login', async (c) => {
    const body = await parseBody(c, loginRequest);
    const byEmail = isEmailIdentifier(body.identifier);
    const identifier = byEmail ? normalizeEmail(body.identifier) : normalizeUsername(body.identifier);
    const info = requestInfo(c, config);
    // A pending (unconfirmed) address is not an identifier: only users.email is matched.
    const [user] = await db
      .select()
      .from(users)
      .where(eq(byEmail ? users.email : users.username, identifier));
    // One counter per account, whichever way it is named; unknown identifiers get their own.
    const userKey = user ? keys.loginUser(user.id) : keys.loginUnknown(identifier);
    const ipKey = info.prefix ? keys.loginIp(info.prefix) : null;
    // Locked requests never reach the password check. IP first: a locked IP never touches the account's counter.
    const attempts = await reserve(ipKey ? [ipKey, userKey] : [userKey]);

    // Unknown users cost the same hashing time as wrong passwords.
    let valid = false;
    if (user) valid = await verifyPassword(user.passwordHash, body.password);
    else await verifyDummy(body.password);
    if (!user || !valid || user.status !== 'active') {
      // Names of nobody can be invented without end: their entries share one cap, accounts are always logged.
      if (user || (await reserveAttempt(db, keys.auditUnknown, now(), UNKNOWN_LOGIN_AUDIT_MAX)) !== null) {
        await audit(db, {
          actorId: null,
          action: 'auth.login',
          targetType: user ? 'user' : null,
          targetId: user?.id ?? null,
          ipPrefix: info.prefix,
          result: 'denied',
          at: now(),
        });
        await noteLock(attempts, { actorId: null, userId: user?.id ?? null, prefix: info.prefix, scope: 'login' });
      }
      throw new ApiException(401, 'auth.invalid_credentials');
    }
    // Only after the password: a wrong one never tells that a temporary password has expired.
    const expiry = user.temporaryPasswordExpiresAt;
    if (user.mustChangePassword && expiry !== null && expiry <= now()) {
      await audit(db, {
        actorId: null,
        action: 'auth.login',
        targetType: 'user',
        targetId: user.id,
        ipPrefix: info.prefix,
        result: 'denied',
        metadata: { reason: 'temporary_password_expired' },
        at: now(),
      });
      await noteLock(attempts, { actorId: null, userId: user.id, prefix: info.prefix, scope: 'login' });
      throw new ApiException(403, 'auth.temporary_password_expired');
    }

    const t = now();
    await resetKey(db, userKey);
    // Only this attempt is given back: the failures of the same IP stay counted.
    if (ipKey) await refundAttempt(db, ipKey);
    if (needsRehash(user.passwordHash)) {
      // Only over the hash just checked: a reset in the meantime must not be undone with the old password.
      const updated = await db
        .update(users)
        .set({ passwordHash: await hashPassword(body.password) })
        .where(and(eq(users.id, user.id), eq(users.passwordHash, user.passwordHash)))
        .returning({ id: users.id });
      if (updated.length === 0) throw new ApiException(401, 'auth.invalid_credentials');
    }
    // Always a brand new session (fixation); a leftover one from this browser is dropped.
    const oldToken = readToken(c, config);
    if (oldToken) await deleteSession(db, hashToken(oldToken));

    const [totp] = await db
      .select({ confirmedAt: totpCredentials.confirmedAt })
      .from(totpCredentials)
      .where(eq(totpCredentials.userId, user.id));
    const partial = totp?.confirmedAt != null;
    const issued = await createSession(db, {
      userId: user.id,
      role: user.role,
      now: t,
      partial,
      userAgent: info.userAgent,
      ipPrefix: info.prefix,
    });
    writeSessionCookie(c, config, issued.token, issued.expiresAt, t);
    if (!partial) {
      await db.update(users).set({ lastLoginAt: t }).where(eq(users.id, user.id));
      await log(c, user.id, 'auth.login');
    }
    return c.json(await stateResponse(issued.token));
  });

  // ─── POST /2fa (login second step) ────────────────────────────────────────
  r.post('/2fa', async (c) => {
    const auth = c.get('auth');
    if (!auth || auth.session.mfaVerifiedAt !== null) throw new ApiException(401, 'auth.challenge_expired');
    const raw: unknown = await c.req.json().catch(() => null);
    const usesRecovery = typeof raw === 'object' && raw !== null && 'recoveryCode' in raw;
    const body = await parseBody(c, usesRecovery ? twoFactorRecovery : twoFactorCode);
    const info = requestInfo(c, config);
    const userKey = keys.twoFaUser(auth.user.id);
    const sessionKey = keys.twoFaSession(auth.sessionId);
    const attempts = await reserve([userKey, sessionKey]);

    const t = now();
    const valid =
      'recoveryCode' in body
        ? await consumeRecoveryCode(db, auth.user.id, body.recoveryCode, t)
        : await checkTotp(auth.user.id, body.code);
    if (!valid) {
      await log(c, auth.user.id, 'auth.2fa_failed', { result: 'denied' });
      await noteLock(attempts, { actorId: auth.user.id, userId: auth.user.id, prefix: info.prefix, scope: '2fa' });
      if (attempts.get(sessionKey)! >= MAX_TOTP_ATTEMPTS_PER_CHALLENGE) {
        await deleteSession(db, auth.sessionId);
        await resetKey(db, sessionKey);
        clearSessionCookie(c, config);
        throw new ApiException(401, 'auth.challenge_expired');
      }
      throw new ApiException(401, 'auth.invalid_code');
    }

    // The challenge may have been consumed or closed in the meantime. The cookie is left alone:
    // the simultaneous request that won may already have replaced it.
    const issued = await rotateSession(db, auth, {
      now: t,
      fresh: true,
      userAgent: info.userAgent,
      ipPrefix: info.prefix,
    }).catch((err: unknown) => {
      if (err instanceof ApiException && err.code === 'auth.unauthenticated') {
        throw new ApiException(401, 'auth.challenge_expired');
      }
      throw err;
    });
    await resetKey(db, userKey);
    await resetKey(db, sessionKey);
    writeSessionCookie(c, config, issued.token, issued.expiresAt, t);
    await db.update(users).set({ lastLoginAt: t }).where(eq(users.id, auth.user.id));
    await log(c, auth.user.id, 'auth.login', { metadata: { method: 'recoveryCode' in body ? 'recovery' : 'totp' } });
    if ('recoveryCode' in body) await log(c, auth.user.id, 'auth.recovery_code_used');
    return c.json(await stateResponse(issued.token));
  });

  // ─── POST /password ───────────────────────────────────────────────────────
  r.post('/password', async (c) => {
    const auth = need(c.get('auth'));
    const body = await parseBody(c, changePasswordRequest);
    const info = requestInfo(c, config);
    const limitKey = keys.reauthUser(auth.user.id);
    const attempts = await reserve([limitKey]);

    const [user] = await db.select().from(users).where(eq(users.id, auth.user.id));
    if (!user || !(await verifyPassword(user.passwordHash, body.currentPassword))) {
      await noteLock(attempts, { actorId: auth.user.id, userId: auth.user.id, prefix: info.prefix, scope: 'password' });
      throw new ApiException(401, 'auth.invalid_credentials');
    }
    // Right password: a new one refused by the policy is not a failed attempt. Only this attempt is given
    // back, the counter is shared with /reauth.
    await refundAttempt(db, limitKey);
    const problem = await checkPasswordPolicy({
      password: body.newPassword,
      username: user.username,
      currentPassword: body.currentPassword,
      hibpFetch: deps.hibpFetch,
      logger: deps.logger,
    });
    if (problem) throw new ApiException(400, 'validation', { fields: { newPassword: problem } });

    const t = now();
    const passwordHash = await hashPassword(body.newPassword);
    // All or nothing: a session revoked in the meantime changes no password.
    const { revoked, issued } = await db.transaction(async (tx) => {
      // A link to confirm a new address, sent before the change, must not take over the account after it.
      await tx
        .update(users)
        .set({
          passwordHash,
          mustChangePassword: false,
          temporaryPasswordExpiresAt: null,
          passwordChangedAt: t,
          pendingEmail: null,
        })
        .where(eq(users.id, user.id));
      await invalidateTokens(tx, user.id, 'reset_password', t);
      await invalidateTokens(tx, user.id, 'verify_email', t);
      const revoked = await deleteOtherSessions(tx, user.id, auth.sessionId);
      const issued = await rotateSession(tx, auth, {
        now: t,
        elevatedUntil: null,
        userAgent: info.userAgent,
        ipPrefix: info.prefix,
      });
      return { revoked, issued };
    });
    await resetKey(db, limitKey);
    writeSessionCookie(c, config, issued.token, issued.expiresAt, t);
    await log(c, user.id, 'auth.password_changed');
    // Replacing a temporary password at the first access is expected: no message.
    if (!user.mustChangePassword) mail.securityNotice('password_changed', user.id);
    if (revoked.length > 0) await log(c, user.id, 'auth.sessions_revoked', { metadata: { count: revoked.length } });
    return c.json(await stateResponse(issued.token));
  });

  // ─── GET /me, POST /logout, POST /logout-others ───────────────────────────
  r.get('/me', async (c) => c.json(await me(need(c.get('auth')), true)));

  // Reachable at every step: the first access starts by choosing the language.
  r.put('/locale', async (c) => {
    const auth = need(c.get('auth'));
    const { locale } = await parseBody(c, localeRequest);
    await db
      .insert(userPreferences)
      .values({ userId: auth.user.id, locale })
      .onConflictDoUpdate({ target: userPreferences.userId, set: { locale, updatedAt: now() } });
    return c.body(null, 204);
  });

  r.post('/logout', async (c) => {
    const auth = c.get('auth');
    if (auth) await deleteSession(db, auth.sessionId);
    clearSessionCookie(c, config);
    return c.body(null, 204);
  });

  r.post('/logout-others', async (c) => {
    const auth = need(c.get('auth'));
    const revoked = await deleteOtherSessions(db, auth.user.id, auth.sessionId);
    await log(c, auth.user.id, 'auth.sessions_revoked', { metadata: { count: revoked.length, scope: 'others' } });
    return c.body(null, 204);
  });

  // ─── POST /reauth ─────────────────────────────────────────────────────────
  r.post('/reauth', async (c) => {
    const auth = need(c.get('auth'));
    const body = await parseBody(c, reauthRequest);
    const info = requestInfo(c, config);
    const limitKey = keys.reauthUser(auth.user.id);
    if (auth.totpConfirmed && body.code === undefined && body.recoveryCode === undefined) {
      throw new ApiException(400, 'validation', { fields: { code: 'auth.errors.required' } });
    }
    const attempts = await reserve([limitKey]);

    const fail = async (code: 'auth.invalid_credentials' | 'auth.invalid_code'): Promise<never> => {
      await log(c, auth.user.id, 'auth.reauth', { result: 'denied' });
      await noteLock(attempts, { actorId: auth.user.id, userId: auth.user.id, prefix: info.prefix, scope: 'reauth' });
      throw new ApiException(401, code);
    };
    const [user] = await db.select().from(users).where(eq(users.id, auth.user.id));
    if (!user || !(await verifyPassword(user.passwordHash, body.password))) return fail('auth.invalid_credentials');
    const t = now();
    // The second factor only after the password: a wrong password never burns a recovery code.
    const recoveryCode = auth.totpConfirmed ? body.recoveryCode : undefined;
    if (auth.totpConfirmed) {
      const valid =
        recoveryCode !== undefined
          ? await consumeRecoveryCode(db, user.id, recoveryCode, t)
          : await checkTotp(user.id, body.code ?? '');
      if (!valid) return fail('auth.invalid_code');
    }

    await resetKey(db, limitKey);
    const issued = await rotateSession(db, auth, {
      now: t,
      elevatedUntil: new Date(t.getTime() + ELEVATION_MS),
      userAgent: info.userAgent,
      ipPrefix: info.prefix,
    });
    writeSessionCookie(c, config, issued.token, issued.expiresAt, t);
    await log(c, user.id, 'auth.reauth');
    if (recoveryCode !== undefined) await log(c, user.id, 'auth.recovery_code_used');
    const state = await loadSession(db, issued.token, t);
    return c.json(await me(need(state), false));
  });

  // ─── 2FA management ───────────────────────────────────────────────────────
  r.post('/2fa/setup', async (c) => {
    const auth = need(c.get('auth'));
    if (auth.totpConfirmed) throw new ApiException(409, 'auth.2fa_already_enabled');
    // A session left open must not be enough to bind somebody else's phone. The mandatory step has just signed in.
    if (auth.step !== 'setup_2fa') assertElevated(auth, now());
    const secret = generateTotpSecret();
    const base32 = base32Encode(secret);
    const values = { secretEnc: encrypt(secretKey, base32), confirmedAt: null, lastUsedStep: null, createdAt: now() };
    await db
      .insert(totpCredentials)
      .values({ userId: auth.user.id, ...values })
      .onConflictDoUpdate({ target: totpCredentials.userId, set: values });
    // Logo only over https: authenticators fetch it from the network and refuse plain http.
    const uri = otpauthUri(secret, auth.user.username, absoluteUrl(config, '/icon-512.png'));
    const response: TotpSetupResponse = {
      otpauthUri: uri,
      qrSvg: await QRCode.toString(uri, { type: 'svg' }),
      secret: groupBy4(base32),
    };
    return c.json(response);
  });

  r.post('/2fa/confirm', async (c) => {
    const auth = need(c.get('auth'));
    const body = await parseBody(c, confirmTotpRequest);
    const info = requestInfo(c, config);
    const limitKey = keys.twoFaUser(auth.user.id);
    if (auth.totpConfirmed) throw new ApiException(409, 'auth.2fa_already_enabled');
    const [cred] = await db
      .select({ id: totpCredentials.userId })
      .from(totpCredentials)
      .where(eq(totpCredentials.userId, auth.user.id));
    if (!cred) throw new ApiException(409, 'auth.2fa_not_pending');
    const attempts = await reserve([limitKey]);
    if (!(await checkTotp(auth.user.id, body.code))) {
      await noteLock(attempts, { actorId: auth.user.id, userId: auth.user.id, prefix: info.prefix, scope: '2fa' });
      throw new ApiException(401, 'auth.invalid_code');
    }
    await resetKey(db, limitKey);
    // Hashed before the transaction: slow, and nothing needs to be locked meanwhile.
    const { codes, hashes } = await newRecoveryCodes();
    const revoked = await db.transaction(async (tx) => {
      await tx.update(users).set({ mustSetup2fa: false }).where(eq(users.id, auth.user.id));
      // A setup restarted since the check has a new secret nobody scanned: its lastUsedStep is empty.
      const confirmed = await tx
        .update(totpCredentials)
        .set({ confirmedAt: now() })
        .where(
          and(
            eq(totpCredentials.userId, auth.user.id),
            isNull(totpCredentials.confirmedAt),
            isNotNull(totpCredentials.lastUsedStep),
          ),
        )
        .returning({ userId: totpCredentials.userId });
      if (confirmed.length === 0) throw new ApiException(409, 'auth.2fa_not_pending');
      await saveRecoveryCodes(tx, auth.user.id, hashes);
      // Sessions opened with the password alone do not survive the second factor.
      return deleteOtherSessions(tx, auth.user.id, auth.sessionId);
    });
    await log(c, auth.user.id, 'auth.2fa_enabled');
    mail.securityNotice('totp_enabled', auth.user.id);
    if (revoked.length > 0)
      await log(c, auth.user.id, 'auth.sessions_revoked', { metadata: { count: revoked.length } });
    return c.json<RecoveryCodesResponse>({ recoveryCodes: codes });
  });

  r.post('/2fa/disable', async (c) => {
    const auth = need(c.get('auth'));
    if (auth.user.role === 'admin') throw new ApiException(403, 'auth.2fa_required_for_admin');
    assertElevated(auth, now());
    if (!auth.totpConfirmed) throw new ApiException(409, 'auth.2fa_not_enabled');
    await db.transaction(async (tx) => {
      await lockUser(tx, auth.user.id);
      await tx.delete(totpCredentials).where(eq(totpCredentials.userId, auth.user.id));
      await tx.delete(recoveryCodes).where(eq(recoveryCodes.userId, auth.user.id));
    });
    await log(c, auth.user.id, 'auth.2fa_disabled');
    mail.securityNotice('totp_disabled', auth.user.id);
    return c.body(null, 204);
  });

  /** New phone: the old secret and recovery codes die, and 2FA must be set up again before anything else. */
  r.post('/2fa/replace', async (c) => {
    const auth = need(c.get('auth'));
    assertElevated(auth, now());
    if (!auth.totpConfirmed) throw new ApiException(409, 'auth.2fa_not_enabled');
    await db.transaction(async (tx) => {
      await tx.update(users).set({ mustSetup2fa: true }).where(eq(users.id, auth.user.id));
      await tx.delete(totpCredentials).where(eq(totpCredentials.userId, auth.user.id));
      await tx.delete(recoveryCodes).where(eq(recoveryCodes.userId, auth.user.id));
      await deleteOtherSessions(tx, auth.user.id, auth.sessionId);
      // The setup step also reaches the email routes: it starts without the elevation used here.
      await tx.update(sessions).set({ elevatedUntil: null }).where(eq(sessions.id, auth.sessionId));
    });
    await log(c, auth.user.id, 'auth.2fa_replaced');
    mail.securityNotice('totp_replaced', auth.user.id);
    return c.body(null, 204);
  });

  r.post('/2fa/recovery-codes', async (c) => {
    const auth = need(c.get('auth'));
    assertElevated(auth, now());
    if (!auth.totpConfirmed) throw new ApiException(409, 'auth.2fa_not_enabled');
    const { codes, hashes } = await newRecoveryCodes();
    await db.transaction(async (tx) => {
      await lockUser(tx, auth.user.id);
      await saveRecoveryCodes(tx, auth.user.id, hashes);
    });
    await log(c, auth.user.id, 'auth.recovery_codes_regenerated');
    return c.json<RecoveryCodesResponse>({ recoveryCodes: codes });
  });

  // ─── Sessions ─────────────────────────────────────────────────────────────
  r.get('/sessions', async (c) => {
    const auth = need(c.get('auth'));
    const t = now();
    const rows = await db
      .select()
      .from(sessions)
      .where(and(eq(sessions.userId, auth.user.id), gt(sessions.idleExpiresAt, t), gt(sessions.absoluteExpiresAt, t)))
      .orderBy(sessions.createdAt);
    return c.json<SessionsResponse>({
      sessions: rows
        .filter((s) => s.mfaVerifiedAt !== null)
        .map((s) => ({
          id: s.id,
          current: s.id === auth.sessionId,
          createdAt: s.createdAt.toISOString(),
          lastSeenAt: s.lastSeenAt.toISOString(),
          userAgent: s.userAgent,
          ipPrefix: s.ipPrefix,
        })),
    });
  });

  r.delete('/sessions/:id', async (c) => {
    const auth = need(c.get('auth'));
    const id = c.req.param('id');
    if (id === auth.sessionId) throw new ApiException(409, 'auth.cannot_revoke_current');
    const removed = await db
      .delete(sessions)
      .where(and(eq(sessions.id, id), eq(sessions.userId, auth.user.id)))
      .returning({ id: sessions.id });
    // Somebody else's session looks exactly like a missing one.
    if (removed.length === 0) throw new ApiException(404, 'not_found');
    await log(c, auth.user.id, 'auth.sessions_revoked', { metadata: { count: 1 } });
    return c.body(null, 204);
  });

  return r;
}
