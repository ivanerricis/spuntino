import type { MiddlewareHandler } from 'hono';
import type { AuthState } from '../auth/types';
import { ApiException } from '../http/errors';
import type { AppEnv } from '../http/env';
import { can, requiresElevation, type Action, type Resource } from './can';

type Mw = MiddlewareHandler<AppEnv>;

/** Signed in and past every login step. */
export const requireAuth: Mw = async (c, next) => {
  const auth = c.get('auth');
  if (!auth) throw new ApiException(401, 'auth.unauthenticated');
  if (auth.step !== 'done') throw new ApiException(403, 'auth.step_required');
  return next();
};

/** Throws 403 auth.reauth_required unless the session was re-authenticated in the last 10 minutes. */
export function assertElevated(auth: AuthState, now: Date): void {
  const until = auth.session.elevatedUntil;
  if (!until || until <= now) throw new ApiException(403, 'auth.reauth_required');
}

/**
 * The one check of a route: the role may do it (can.ts) and, for the sensitive actions, the password was typed again
 * a moment ago. Whether an action is sensitive is written only in can.ts.
 */
export function authorize(
  auth: AuthState | null | undefined,
  action: Action,
  now: Date,
  resource?: Resource,
): AuthState {
  if (!auth) throw new ApiException(401, 'auth.unauthenticated');
  if (!can({ id: auth.user.id, role: auth.user.role }, action, resource)) throw new ApiException(403, 'auth.forbidden');
  if (requiresElevation(action)) assertElevated(auth, now);
  return auth;
}

/** The same, for a whole router. */
export const requireCan =
  (action: Action, now: () => Date): Mw =>
  async (c, next) => {
    authorize(c.get('auth'), action, now());
    return next();
  };
