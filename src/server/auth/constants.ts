import type { Role } from './types';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;

/** Session lifetimes (docs/analisi.md §9). */
export const SESSION_LIMITS: Record<Role, { idleMs: number; absoluteMs: number; slideEveryMs: number }> = {
  // Sliding update at most every 10 minutes for users.
  user: { idleMs: 14 * DAY, absoluteMs: 30 * DAY, slideEveryMs: 10 * MIN },
  // Same as users (user's decision for v1.0, 2026-12-16; it was 30 minutes idle and 12 hours absolute).
  // Sensitive admin actions still need a fresh re-authentication (ELEVATION_MS).
  admin: { idleMs: 14 * DAY, absoluteMs: 30 * DAY, slideEveryMs: 10 * MIN },
};
export const PARTIAL_SESSION_MS = 5 * MIN;
export const ELEVATION_MS = 10 * MIN;

/** Rate limiting: 5 failures within 10 minutes lock the key for 10 minutes. */
export const THROTTLE_MAX_FAILURES = 5;
export const THROTTLE_WINDOW_MS = 10 * MIN;
export const THROTTLE_RETENTION_MS = DAY;
/** Audit entries for sign-ins with names of nobody, all addresses together, per window. */
export const UNKNOWN_LOGIN_AUDIT_MAX = 50;

export const TOTP_STEP_SECONDS = 30;
export const TOTP_WINDOW = 1;
export const REMINDER_INTERVAL_MS = 7 * DAY;
export const MAX_TOTP_ATTEMPTS_PER_CHALLENGE = 5;

export const SESSION_COOKIE_SECURE = '__Host-spuntino_session';
/** __Host- needs Secure, which browsers refuse over plain http (local development). */
export const SESSION_COOKIE_PLAIN = 'spuntino_session';
export const TOTP_ISSUER = 'Spuntino';
