import { createHash, randomBytes } from 'node:crypto';
import { and, eq, lte, ne, or } from 'drizzle-orm';
import type { AuthStep } from '@shared/auth';
import type { Database } from '../db/client';
import { sessions, totpCredentials, users } from '../db/schema';
import { ApiException } from '../http/errors';
import { PARTIAL_SESSION_MS, SESSION_LIMITS } from './constants';
import type { AuthState, Role } from './types';

export const newToken = (): string => randomBytes(32).toString('base64url');
/** The database only ever sees the SHA-256 of the token. */
export const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex');

export function computeStep(s: {
  partial: boolean;
  totpConfirmed: boolean;
  role: Role;
  mustChangePassword: boolean;
  mustSetup2fa: boolean;
  /** An address is set, confirmed or waiting for its link. */
  hasEmail: boolean;
}): AuthStep {
  if (s.partial && s.totpConfirmed) return 'totp';
  if (s.mustChangePassword) return 'change_password';
  if (!s.hasEmail) return 'add_email';
  // Without a confirmed TOTP: admins always, users when an admin reset their 2FA.
  if (!s.totpConfirmed && (s.role === 'admin' || s.mustSetup2fa)) return 'setup_2fa';
  return 'done';
}

export interface NewSession {
  userId: string;
  role: Role;
  now: Date;
  /** Password verified but TOTP pending: lives 5 minutes and cannot slide. */
  partial?: boolean;
  userAgent?: string | null;
  ipPrefix?: string | null;
  /** Rotation keeps the original lifetime and creation time. */
  inherit?: { createdAt: Date; absoluteExpiresAt: Date };
  elevatedUntil?: Date | null;
}

export interface IssuedSession {
  token: string;
  /** When the cookie should stop being sent: the absolute expiry of the session. */
  expiresAt: Date;
}

export async function createSession(db: Pick<Database, 'insert'>, s: NewSession): Promise<IssuedSession> {
  const token = newToken();
  const limits = SESSION_LIMITS[s.role];
  const partial = s.partial === true;
  const absoluteExpiresAt = partial
    ? new Date(s.now.getTime() + PARTIAL_SESSION_MS)
    : (s.inherit?.absoluteExpiresAt ?? new Date(s.now.getTime() + limits.absoluteMs));
  const idleExpiresAt = partial
    ? absoluteExpiresAt
    : new Date(Math.min(s.now.getTime() + limits.idleMs, absoluteExpiresAt.getTime()));
  await db.insert(sessions).values({
    id: hashToken(token),
    userId: s.userId,
    createdAt: s.inherit?.createdAt ?? s.now,
    lastSeenAt: s.now,
    idleExpiresAt,
    absoluteExpiresAt,
    // Full sessions record when they became fully authenticated; null means "partial".
    mfaVerifiedAt: partial ? null : s.now,
    elevatedUntil: s.elevatedUntil ?? null,
    userAgent: s.userAgent?.slice(0, 120) ?? null,
    ipPrefix: s.ipPrefix ?? null,
  });
  return { token, expiresAt: absoluteExpiresAt };
}

/** Token → state, or null (unknown, expired, user disabled or pending deletion). Dead sessions are deleted. */
export async function loadSession(db: Database, token: string, now: Date): Promise<AuthState | null> {
  const id = hashToken(token);
  const [row] = await db
    .select({ s: sessions, u: users, totpConfirmedAt: totpCredentials.confirmedAt })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .leftJoin(totpCredentials, eq(totpCredentials.userId, users.id))
    .where(eq(sessions.id, id));
  if (!row) return null;
  const { s, u } = row;
  const totpConfirmed = row.totpConfirmedAt !== null;
  const partial = s.mfaVerifiedAt === null;
  const dead =
    s.idleExpiresAt <= now ||
    s.absoluteExpiresAt <= now ||
    u.status !== 'active' ||
    // A partial session only makes sense while a TOTP is configured.
    (partial && !totpConfirmed);
  if (dead) {
    await db.delete(sessions).where(eq(sessions.id, id));
    return null;
  }
  // Sliding idle expiry, throttled to one write per interval.
  const limits = SESSION_LIMITS[u.role];
  if (!partial && now.getTime() - s.lastSeenAt.getTime() >= limits.slideEveryMs) {
    await db
      .update(sessions)
      .set({
        lastSeenAt: now,
        idleExpiresAt: new Date(Math.min(now.getTime() + limits.idleMs, s.absoluteExpiresAt.getTime())),
      })
      .where(eq(sessions.id, id));
  }
  return {
    sessionId: id,
    user: {
      id: u.id,
      username: u.username,
      role: u.role,
      mustChangePassword: u.mustChangePassword,
      mustSetup2fa: u.mustSetup2fa,
      last2faReminderAt: u.last2faReminderAt,
    },
    session: {
      createdAt: s.createdAt,
      absoluteExpiresAt: s.absoluteExpiresAt,
      mfaVerifiedAt: s.mfaVerifiedAt,
      elevatedUntil: s.elevatedUntil,
    },
    totpConfirmed,
    step: computeStep({
      partial,
      totpConfirmed,
      role: u.role,
      mustChangePassword: u.mustChangePassword,
      mustSetup2fa: u.mustSetup2fa,
      hasEmail: u.email !== null || u.pendingEmail !== null,
    }),
  };
}

export const deleteSession = (db: Pick<Database, 'delete'>, id: string) =>
  db.delete(sessions).where(eq(sessions.id, id));

export const deleteOtherSessions = (db: Pick<Database, 'delete'>, userId: string, keepId: string) =>
  db
    .delete(sessions)
    .where(and(eq(sessions.userId, userId), ne(sessions.id, keepId)))
    .returning({ id: sessions.id });

export const deleteAllSessions = (db: Pick<Database, 'delete'>, userId: string) =>
  db.delete(sessions).where(eq(sessions.userId, userId)).returning({ id: sessions.id });

/**
 * Replaces the token: old row deleted, new row (same lifetime unless the caller says otherwise).
 * A session already consumed or revoked (by a simultaneous request) is never brought back.
 */
export async function rotateSession(
  db: Pick<Database, 'transaction'>,
  state: AuthState,
  opts: {
    now: Date;
    elevatedUntil?: Date | null;
    fresh?: boolean;
    userAgent?: string | null;
    ipPrefix?: string | null;
  },
): Promise<IssuedSession> {
  const partial = state.session.mfaVerifiedAt === null && !opts.fresh;
  return db.transaction(async (tx) => {
    const consumed = await deleteSession(tx, state.sessionId).returning({ id: sessions.id });
    if (consumed.length === 0) throw new ApiException(401, 'auth.unauthenticated');
    return createSession(tx, {
      userId: state.user.id,
      role: state.user.role,
      now: opts.now,
      partial,
      userAgent: opts.userAgent ?? null,
      ipPrefix: opts.ipPrefix ?? null,
      // Promoting a partial session starts the full lifetime; any other rotation keeps the old one.
      ...(state.session.mfaVerifiedAt !== null
        ? { inherit: { createdAt: state.session.createdAt, absoluteExpiresAt: state.session.absoluteExpiresAt } }
        : {}),
      elevatedUntil: opts.elevatedUntil !== undefined ? opts.elevatedUntil : state.session.elevatedUntil,
    });
  });
}

/** For the daily job and `spuntino sessions purge`. */
export async function purgeExpiredSessions(db: Database, now: Date): Promise<number> {
  const rows = await db
    .delete(sessions)
    .where(or(lte(sessions.idleExpiresAt, now), lte(sessions.absoluteExpiresAt, now)))
    .returning({ id: sessions.id });
  return rows.length;
}
