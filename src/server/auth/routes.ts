import { absoluteUrl } from '../config';
import { and, eq, gt, isNull, lt, or } from 'drizzle-orm';
import { Hono } from 'hono';
import QRCode from 'qrcode';
import { z } from 'zod';
import {
  changePasswordRequest,
  confirmTotpRequest,
  localeRequest,
  loginRequest,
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
import type { AppEnv } from '../http/env';
import { ApiException } from '../http/errors';
import { parseBody } from '../http/validate';
import { base32Decode, base32Encode, groupBy4 } from './base32';
import { ELEVATION_MS, MAX_TOTP_ATTEMPTS_PER_CHALLENGE, REMINDER_INTERVAL_MS } from './constants';
import { clearSessionCookie, readToken, requestInfo, writeSessionCookie, type AuthDeps } from './context';
import { checkPasswordPolicy } from './password-policy';
import { hashPassword, needsRehash, verifyDummy, verifyPassword } from './password';
import { consumeRecoveryCode, replaceRecoveryCodes } from './recovery-codes';
import { decrypt, encrypt } from './secret-box';
import { createSession, deleteOtherSessions, deleteSession, hashToken, loadSession, rotateSession } from './sessions';
import { firstLock, keys, recordFailure, resetKey } from './throttle';
import { generateTotpSecret, otpauthUri, verifyTotp } from './totp';
import type { AuthState } from './types';
import { avatarDto } from '../profile/avatar';

const twoFactorCode = z.strictObject({ code: totpCodeSchema });
const twoFactorRecovery = z.strictObject({ recoveryCode: recoveryCodeSchema });

export function createAuthRoutes(deps: AuthDeps) {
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
    return { step: state.step, me: await buildMe(state, reminder) };
  }

  async function buildMe(state: AuthState, reminder: boolean): Promise<Me> {
    const t = now();
    const { user } = state;
    let show2faReminder = false;
    if (
      reminder &&
      state.step === 'done' &&
      user.role === 'user' &&
      !state.totpConfirmed &&
      (!user.last2faReminderAt || t.getTime() - user.last2faReminderAt.getTime() > REMINDER_INTERVAL_MS)
    ) {
      show2faReminder = true;
      await db.update(users).set({ last2faReminderAt: t }).where(eq(users.id, user.id));
    }
    const until = state.session.elevatedUntil;
    const [[prefs], [profile]] = await Promise.all([
      db.select({ locale: userPreferences.locale }).from(userPreferences).where(eq(userPreferences.userId, user.id)),
      db
        .select({ displayName: users.displayName, avatarKind: users.avatarKind, avatarKey: users.avatarKey })
        .from(users)
        .where(eq(users.id, user.id)),
    ]);
    const locale = prefs?.locale === 'it' || prefs?.locale === 'en' ? prefs.locale : null;
    return {
      id: user.id,
      username: user.username,
      role: user.role,
      twoFactorEnabled: state.totpConfirmed,
      show2faReminder,
      elevatedUntil: until && until > t ? until.toISOString() : null,
      locale,
      step: state.step,
      displayName: profile?.displayName ?? null,
      avatar: avatarDto(profile?.avatarKind ?? 'initials', profile?.avatarKey ?? null),
    };
  }

  async function lockOut(lockKeys: string[], actorId: string | null, prefix: string | null, scope: string) {
    const wait = await firstLock(db, lockKeys, now());
    if (wait === null) return;
    await audit(db, {
      actorId,
      action: 'auth.login_locked',
      ipPrefix: prefix,
      result: 'denied',
      metadata: { scope },
      at: now(),
    });
    throw new ApiException(429, 'auth.too_many_attempts', { retryAfter: wait });
  }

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
    const username = normalizeUsername(body.username);
    const info = requestInfo(c, config);
    const userKey = keys.loginUser(username);
    const failKeys = info.prefix ? [userKey, keys.loginIp(info.prefix)] : [userKey];
    // Locked requests never reach the password check.
    await lockOut(failKeys, null, info.prefix, 'login');

    const [user] = await db.select().from(users).where(eq(users.username, username));
    // Unknown users cost the same hashing time as wrong passwords.
    let valid = false;
    if (user) valid = await verifyPassword(user.passwordHash, body.password);
    else await verifyDummy(body.password);
    if (!user || !valid || user.status !== 'active') {
      for (const key of failKeys) await recordFailure(db, key, now());
      await audit(db, {
        actorId: null,
        action: 'auth.login',
        targetType: user ? 'user' : null,
        targetId: user?.id ?? null,
        ipPrefix: info.prefix,
        result: 'denied',
        at: now(),
      });
      throw new ApiException(401, 'auth.invalid_credentials');
    }

    const t = now();
    await resetKey(db, userKey);
    if (needsRehash(user.passwordHash)) {
      await db
        .update(users)
        .set({ passwordHash: await hashPassword(body.password) })
        .where(eq(users.id, user.id));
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
    await lockOut([userKey], auth.user.id, info.prefix, '2fa');

    const t = now();
    const valid =
      'recoveryCode' in body
        ? await consumeRecoveryCode(db, auth.user.id, body.recoveryCode, t)
        : await checkTotp(auth.user.id, body.code);
    if (!valid) {
      await recordFailure(db, userKey, t);
      const attempts = await recordFailure(db, sessionKey, t);
      await log(c, auth.user.id, 'auth.2fa_failed', { result: 'denied' });
      if (attempts >= MAX_TOTP_ATTEMPTS_PER_CHALLENGE) {
        await deleteSession(db, auth.sessionId);
        await resetKey(db, sessionKey);
        clearSessionCookie(c, config);
        throw new ApiException(401, 'auth.challenge_expired');
      }
      throw new ApiException(401, 'auth.invalid_code');
    }

    await resetKey(db, userKey);
    await resetKey(db, sessionKey);
    const issued = await rotateSession(db, auth, {
      now: t,
      fresh: true,
      userAgent: info.userAgent,
      ipPrefix: info.prefix,
    });
    writeSessionCookie(c, config, issued.token, issued.expiresAt, t);
    await db.update(users).set({ lastLoginAt: t }).where(eq(users.id, auth.user.id));
    await log(c, auth.user.id, 'auth.login', { metadata: { method: 'recovery' in body ? 'recovery' : 'totp' } });
    if ('recoveryCode' in body) await log(c, auth.user.id, 'auth.recovery_code_used');
    return c.json(await stateResponse(issued.token));
  });

  // ─── POST /password ───────────────────────────────────────────────────────
  r.post('/password', async (c) => {
    const auth = need(c.get('auth'));
    const body = await parseBody(c, changePasswordRequest);
    const info = requestInfo(c, config);
    const limitKey = keys.reauthUser(auth.user.id);
    await lockOut([limitKey], auth.user.id, info.prefix, 'password');

    const [user] = await db.select().from(users).where(eq(users.id, auth.user.id));
    if (!user || !(await verifyPassword(user.passwordHash, body.currentPassword))) {
      await recordFailure(db, limitKey, now());
      throw new ApiException(401, 'auth.invalid_credentials');
    }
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
    await db
      .update(users)
      .set({ passwordHash, mustChangePassword: false, passwordChangedAt: t })
      .where(eq(users.id, user.id));
    const revoked = await deleteOtherSessions(db, user.id, auth.sessionId);
    await resetKey(db, limitKey);
    const issued = await rotateSession(db, auth, {
      now: t,
      elevatedUntil: null,
      userAgent: info.userAgent,
      ipPrefix: info.prefix,
    });
    writeSessionCookie(c, config, issued.token, issued.expiresAt, t);
    await log(c, user.id, 'auth.password_changed');
    if (revoked.length > 0) await log(c, user.id, 'auth.sessions_revoked', { metadata: { count: revoked.length } });
    return c.json(await stateResponse(issued.token));
  });

  // ─── GET /me, POST /logout, POST /logout-others ───────────────────────────
  r.get('/me', async (c) => c.json(await buildMe(need(c.get('auth')), true)));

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
    await lockOut([limitKey], auth.user.id, info.prefix, 'reauth');
    if (auth.totpConfirmed && body.code === undefined) {
      throw new ApiException(400, 'validation', { fields: { code: 'auth.errors.required' } });
    }

    const fail = async (code: 'auth.invalid_credentials' | 'auth.invalid_code'): Promise<never> => {
      await recordFailure(db, limitKey, now());
      await log(c, auth.user.id, 'auth.reauth', { result: 'denied' });
      throw new ApiException(401, code);
    };
    const [user] = await db.select().from(users).where(eq(users.id, auth.user.id));
    if (!user || !(await verifyPassword(user.passwordHash, body.password))) return fail('auth.invalid_credentials');
    if (auth.totpConfirmed && !(await checkTotp(user.id, body.code ?? ''))) return fail('auth.invalid_code');

    const t = now();
    await resetKey(db, limitKey);
    const issued = await rotateSession(db, auth, {
      now: t,
      elevatedUntil: new Date(t.getTime() + ELEVATION_MS),
      userAgent: info.userAgent,
      ipPrefix: info.prefix,
    });
    writeSessionCookie(c, config, issued.token, issued.expiresAt, t);
    await log(c, user.id, 'auth.reauth');
    const state = await loadSession(db, issued.token, t);
    return c.json(await buildMe(need(state), false));
  });

  // ─── 2FA management ───────────────────────────────────────────────────────
  r.post('/2fa/setup', async (c) => {
    const auth = need(c.get('auth'));
    if (auth.totpConfirmed) throw new ApiException(409, 'auth.2fa_already_enabled');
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
    await lockOut([limitKey], auth.user.id, info.prefix, '2fa');
    if (auth.totpConfirmed) throw new ApiException(409, 'auth.2fa_already_enabled');
    const [cred] = await db
      .select({ id: totpCredentials.userId })
      .from(totpCredentials)
      .where(eq(totpCredentials.userId, auth.user.id));
    if (!cred) throw new ApiException(409, 'auth.2fa_not_pending');
    if (!(await checkTotp(auth.user.id, body.code))) {
      await recordFailure(db, limitKey, now());
      throw new ApiException(401, 'auth.invalid_code');
    }
    await resetKey(db, limitKey);
    await db.update(totpCredentials).set({ confirmedAt: now() }).where(eq(totpCredentials.userId, auth.user.id));
    await db.update(users).set({ mustSetup2fa: false }).where(eq(users.id, auth.user.id));
    const codes = await replaceRecoveryCodes(db, auth.user.id);
    await log(c, auth.user.id, 'auth.2fa_enabled');
    return c.json<RecoveryCodesResponse>({ recoveryCodes: codes });
  });

  r.post('/2fa/disable', async (c) => {
    const auth = need(c.get('auth'));
    if (auth.user.role === 'admin') throw new ApiException(403, 'auth.2fa_required_for_admin');
    assertElevated(auth, now());
    if (!auth.totpConfirmed) throw new ApiException(409, 'auth.2fa_not_enabled');
    await db.delete(totpCredentials).where(eq(totpCredentials.userId, auth.user.id));
    await db.delete(recoveryCodes).where(eq(recoveryCodes.userId, auth.user.id));
    await log(c, auth.user.id, 'auth.2fa_disabled');
    return c.body(null, 204);
  });

  r.post('/2fa/recovery-codes', async (c) => {
    const auth = need(c.get('auth'));
    assertElevated(auth, now());
    if (!auth.totpConfirmed) throw new ApiException(409, 'auth.2fa_not_enabled');
    const codes = await replaceRecoveryCodes(db, auth.user.id);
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
