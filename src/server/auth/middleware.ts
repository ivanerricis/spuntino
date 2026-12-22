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
  add_email: ['POST /api/auth/email', 'POST /api/auth/email/resend'],
  // The email routes too: an admin lands here right after the first address and may have mistyped it.
  // An address that is already set still needs re-authentication, which is not possible at this step.
  setup_2fa: [
    'POST /api/auth/2fa/setup',
    'POST /api/auth/2fa/confirm',
    'POST /api/auth/email',
    'POST /api/auth/email/resend',
  ],
};
const ALWAYS = [
  'POST /api/auth/logout',
  'GET /api/auth/me',
  'PUT /api/auth/locale',
  'POST /api/auth/login',
  'GET /api/version',
  // Public: the links of the emails may be opened while a half-finished session is still around.
  'GET /api/auth/config',
  'POST /api/auth/verify-email',
  'POST /api/auth/forgot-password',
  'POST /api/auth/reset-password',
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
