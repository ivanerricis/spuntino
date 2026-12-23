import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { Logger } from 'pino';
import type { AppConfig } from '../config';
import type { Database } from '../db/client';
import { clientIp, ipPrefix } from '../http/client-ip';
import { SESSION_COOKIE_PLAIN, SESSION_COOKIE_SECURE } from './constants';
import type { FetchLike } from './hibp';

export interface AuthDeps {
  db: Database;
  config: AppConfig;
  logger: Logger;
  /** Injectable clock: every time-dependent rule reads it, so tests can move time. */
  now: () => Date;
  /** Null when HIBP_ENABLED is false. */
  hibpFetch: FetchLike | null;
  /** AES-256-GCM key (APP_SECRET_KEY). */
  secretKey: Buffer;
}

const isHttps = (config: AppConfig) => config.origin.startsWith('https:');
/** __Host- needs Secure; over plain http (local development) the plain name is used. */
export const cookieName = (config: AppConfig) => (isHttps(config) ? SESSION_COOKIE_SECURE : SESSION_COOKIE_PLAIN);

export function readToken(c: Context, config: AppConfig): string | undefined {
  return getCookie(c, cookieName(config));
}

export function writeSessionCookie(c: Context, config: AppConfig, token: string, expiresAt: Date, now: Date): void {
  setCookie(c, cookieName(config), token, {
    httpOnly: true,
    secure: isHttps(config),
    sameSite: 'Lax',
    path: '/',
    maxAge: Math.max(1, Math.floor((expiresAt.getTime() - now.getTime()) / 1000)),
  });
}

/**
 * The current session is over: drops the cookie and asks the browser to empty its HTTP cache, where photos stay
 * for a year. Only "cache": preferences (localStorage) and the service worker stay. Ignored over plain http.
 */
export function clearSessionCookie(c: Context, config: AppConfig): void {
  deleteCookie(c, cookieName(config), { path: '/', secure: isHttps(config) });
  c.header('Clear-Site-Data', '"cache"');
}

/** Request facts stored with sessions and audit entries. */
export function requestInfo(c: Context, config: AppConfig) {
  const ip = clientIp(c, config.TRUST_PROXY);
  return { ip, prefix: ipPrefix(ip), userAgent: c.req.header('user-agent')?.slice(0, 120) ?? null };
}
