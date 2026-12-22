import { createHash } from 'node:crypto';
import { eq, like, lt, sql } from 'drizzle-orm';
import type { Database } from '../db/client';
import { authThrottle } from '../db/schema';
import { THROTTLE_MAX_FAILURES, THROTTLE_RETENTION_MS, THROTTLE_WINDOW_MS } from './constants';

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

/** Seconds to wait when the key is locked, else null. Does not modify anything. */
export async function lockedFor(db: Database, key: string, now: Date): Promise<number | null> {
  const [row] = await db
    .select({ lockedUntil: authThrottle.lockedUntil })
    .from(authThrottle)
    .where(eq(authThrottle.key, key));
  if (!row?.lockedUntil || row.lockedUntil <= now) return null;
  return Math.max(1, Math.ceil((row.lockedUntil.getTime() - now.getTime()) / 1000));
}

/** First locked key among the given ones (the longest wait wins), or null. */
export async function firstLock(db: Database, keys: string[], now: Date): Promise<number | null> {
  let wait: number | null = null;
  for (const key of keys) {
    const s = await lockedFor(db, key, now);
    if (s !== null && (wait === null || s > wait)) wait = s;
  }
  return wait;
}

/**
 * Counts a failure in one atomic upsert: a fresh window starts after 10 minutes, the 5th failure
 * in a window locks the key for 10 minutes. Times come from the injected clock, never from the DB.
 */
export async function recordFailure(db: Database, key: string, now: Date): Promise<number> {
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
        lockedUntil: sql`(case when ${failures} >= ${THROTTLE_MAX_FAILURES} then ${nowIso}::timestamptz + (${windowMs}::double precision * interval '1 millisecond') else null end)`,
      },
    })
    .returning({ failures: authThrottle.failures });
  return row?.failures ?? 1;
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
};
