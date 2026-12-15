import type { MiddlewareHandler } from 'hono';
import type { AuthStep } from '@shared/auth';
import { ApiException } from '../http/errors';
import type { AppEnv } from '../http/env';
import { clearSessionCookie, readToken, type AuthDeps } from './context';
import { loadSession } from './sessions';

/** Resolves the session cookie into c.var.auth (null when absent or invalid). */
export const sessionMiddleware =
  ({ db, config, now }: AuthDeps): MiddlewareHandler<AppEnv> =>
  async (c, next) => {
    const token = readToken(c, config);
    let state = null;
    if (token) {
      state = await loadSession(db, token, now());
      if (!state) clearSessionCookie(c, config);
    }
    c.set('auth', state);
    return next();
  };

/** Routes reachable at each incomplete step; everything else answers 403 auth.step_required. */
const ALLOWED: Record<Exclude<AuthStep, 'done'>, readonly string[]> = {
  totp: ['POST /api/auth/2fa'],
  change_password: ['POST /api/auth/password'],
  setup_2fa: ['POST /api/auth/2fa/setup', 'POST /api/auth/2fa/confirm'],
};
const ALWAYS = [
  'POST /api/auth/logout',
  'GET /api/auth/me',
  'PUT /api/auth/locale',
  'POST /api/auth/login',
  'GET /api/version',
];

export const stepGuard: MiddlewareHandler<AppEnv> = async (c, next) => {
  const auth = c.get('auth');
  if (auth && auth.step !== 'done') {
    const route = `${c.req.method} ${c.req.path}`;
    if (!ALWAYS.includes(route) && !ALLOWED[auth.step].includes(route)) {
      throw new ApiException(403, 'auth.step_required');
    }
  }
  return next();
};
