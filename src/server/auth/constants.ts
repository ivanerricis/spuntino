import type { Role } from './types';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/** Session lifetimes (docs/analisi.md §9). */
export const SESSION_LIMITS: Record<Role, { idleMs: number; absoluteMs: number; slideEveryMs: number }> = {
  // Sliding update at most every 10 minutes for users.
  user: { idleMs: 14 * DAY, absoluteMs: 30 * DAY, slideEveryMs: 10 * MIN },
  // Admins have a 30-minute idle window: a 10-minute granularity would make it uselessly coarse, so every minute.
  admin: { idleMs: 30 * MIN, absoluteMs: 12 * HOUR, slideEveryMs: MIN },
};
export const PARTIAL_SESSION_MS = 5 * MIN;
export const ELEVATION_MS = 10 * MIN;

/** Rate limiting: 5 failures within 10 minutes lock the key for 10 minutes. */
export const THROTTLE_MAX_FAILURES = 5;
export const THROTTLE_WINDOW_MS = 10 * MIN;
export const THROTTLE_RETENTION_MS = DAY;

export const TOTP_STEP_SECONDS = 30;
export const TOTP_WINDOW = 1;
export const REMINDER_INTERVAL_MS = 7 * DAY;
export const MAX_TOTP_ATTEMPTS_PER_CHALLENGE = 5;

export const SESSION_COOKIE_SECURE = '__Host-spuntino_session';
/** __Host- needs Secure, which browsers refuse over plain http (local development). */
export const SESSION_COOKIE_PLAIN = 'spuntino_session';
export const TOTP_ISSUER = 'Spuntino';
