import { createHash } from 'node:crypto';
import { and, eq, isNull, like, lt, lte, or, sql } from 'drizzle-orm';
import type { Database } from '../db/client';
import { authThrottle } from '../db/schema';
import { THROTTLE_MAX_FAILURES, THROTTLE_RETENTION_MS, THROTTLE_WINDOW_MS } from './constants';

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

/** Seconds to wait when the key is locked, else null. */
async function lockedFor(db: Database, key: string, now: Date): Promise<number | null> {
  const [row] = await db
    .select({ lockedUntil: authThrottle.lockedUntil })
    .from(authThrottle)
    .where(eq(authThrottle.key, key));
  if (!row?.lockedUntil || row.lockedUntil <= now) return null;
  return Math.max(1, Math.ceil((row.lockedUntil.getTime() - now.getTime()) / 1000));
}

/**
 * Counts an attempt BEFORE it is verified, in one atomic upsert, so that simultaneous requests cannot
 * all pass the check: a fresh window starts after 10 minutes, the 5th attempt in a window locks the key
 * for 10 minutes. A locked key is left untouched (null: refused). Returns the attempts of the window.
 * Times come from the injected clock, never from the DB. `max` changes the limit for counters that are not
 * failed credentials.
 */
export async function reserveAttempt(
  db: Database,
  key: string,
  now: Date,
  max = THROTTLE_MAX_FAILURES,
): Promise<number | null> {
  const nowIso = now.toISOString();
  const windowMs = THROTTLE_WINDOW_MS;
  const expired = sql`${authThrottle.windowStart} + (${windowMs}::double precision * interval '1 millisecond') <= ${nowIso}::timestamptz`;
  const failures = sql`(case when ${expired} then 1 else ${authThrottle.failures} + 1 end)`;
  const [row] = await db
    .insert(authThrottle)
    .values({ key, failures: 1, windowStart: now, lockedUntil: null })
    .onConflictDoUpdate({
      target: authThrottle.key,
      set: {
        failures,
        windowStart: sql`(case when ${expired} then ${nowIso}::timestamptz else ${authThrottle.windowStart} end)`,
        lockedUntil: sql`(case when ${failures} >= ${max} then ${nowIso}::timestamptz + (${windowMs}::double precision * interval '1 millisecond') else null end)`,
      },
      setWhere: or(isNull(authThrottle.lockedUntil), lte(authThrottle.lockedUntil, now))!,
    })
    .returning({ failures: authThrottle.failures });
  return row?.failures ?? null;
}

/** Gives back one reserved attempt that turned out not to be a failure; the lock goes if it falls under the limit. */
export async function refundAttempt(db: Database, key: string): Promise<void> {
  await db
    .update(authThrottle)
    .set({
      failures: sql`${authThrottle.failures} - 1`,
      lockedUntil: sql`(case when ${authThrottle.failures} - 1 < ${THROTTLE_MAX_FAILURES} then null else ${authThrottle.lockedUntil} end)`,
    })
    .where(eq(authThrottle.key, key));
  await db.delete(authThrottle).where(and(eq(authThrottle.key, key), lte(authThrottle.failures, 0)));
}

export type Reservation =
  /** `attempts`: by key, including this one. */
  { ok: true; attempts: Map<string, number> } | { ok: false; retryAfter: number };

/**
 * Reserves an attempt on every key, in the given order (callers keep it stable). When one is locked the
 * others are given back and the answer carries the longest wait.
 */
export async function reserveAttempts(db: Database, list: string[], now: Date): Promise<Reservation> {
  const attempts = new Map<string, number>();
  for (const key of list) {
    const n = await reserveAttempt(db, key, now);
    if (n !== null) {
      attempts.set(key, n);
      continue;
    }
    for (const reserved of attempts.keys()) await refundAttempt(db, reserved);
    let retryAfter = 1;
    for (const k of list) retryAfter = Math.max(retryAfter, (await lockedFor(db, k, now)) ?? 0);
    return { ok: false, retryAfter };
  }
  return { ok: true, attempts };
}

export async function resetKey(db: Database, key: string): Promise<void> {
  await db.delete(authThrottle).where(eq(authThrottle.key, key));
}

export async function resetKeysLike(db: Database, pattern: string): Promise<void> {
  await db.delete(authThrottle).where(like(authThrottle.key, pattern));
}

/** Daily cleanup: rows whose window started more than 24 hours ago. */
export async function purgeThrottle(db: Database, now: Date): Promise<number> {
  const rows = await db
    .delete(authThrottle)
    .where(lt(authThrottle.windowStart, new Date(now.getTime() - THROTTLE_RETENTION_MS)))
    .returning({ key: authThrottle.key });
  return rows.length;
}

export const keys = {
  loginUser: (userId: string) => `login:user:${userId}`,
  /** Identifiers of nobody: hashed, an email address can be longer than the key column. */
  loginUnknown: (identifier: string) => `login:unknown:${sha256(identifier)}`,
  loginIp: (ipPrefix: string) => `login:ip:${ipPrefix}`,
  twoFaUser: (userId: string) => `2fa:user:${userId}`,
  twoFaSession: (sessionId: string) => `2fa:session:${sessionId}`,
  reauthUser: (userId: string) => `reauth:user:${userId}`,
  forgotIp: (ipPrefix: string) => `forgot:ip:${ipPrefix}`,
  forgotIdentifier: (identifier: string) => `forgot:id:${sha256(identifier)}`,
  emailSend: (userId: string) => `email:user:${userId}`,
  auditUnknown: 'audit:unknown-login',
};
