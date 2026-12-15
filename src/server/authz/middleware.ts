import type { MiddlewareHandler } from 'hono';
import type { AuthState, Role } from '../auth/types';
import { ApiException } from '../http/errors';
import type { AppEnv } from '../http/env';
import { can, type Action, type Resource } from './can';

type Mw = MiddlewareHandler<AppEnv>;

/** Signed in and past every login step. */
export const requireAuth: Mw = async (c, next) => {
  const auth = c.get('auth');
  if (!auth) throw new ApiException(401, 'auth.unauthenticated');
  if (auth.step !== 'done') throw new ApiException(403, 'auth.step_required');
  return next();
};

export const requireRole =
  (role: Role): Mw =>
  async (c, next) => {
    const auth = c.get('auth');
    if (!auth) throw new ApiException(401, 'auth.unauthenticated');
    if (auth.step !== 'done') throw new ApiException(403, 'auth.step_required');
    if (auth.user.role !== role) throw new ApiException(403, 'auth.forbidden');
    return next();
  };

/** Throws 403 auth.reauth_required unless the session was re-authenticated in the last 10 minutes. */
export function assertElevated(auth: AuthState, now: Date): void {
  const until = auth.session.elevatedUntil;
  if (!until || until <= now) throw new ApiException(403, 'auth.reauth_required');
}

export const requireElevated =
  (now: () => Date): Mw =>
  async (c, next) => {
    const auth = c.get('auth');
    if (!auth) throw new ApiException(401, 'auth.unauthenticated');
    assertElevated(auth, now());
    return next();
  };

/** Route-level check for actions that do not depend on a specific resource. */
export const requireCan =
  (action: Action, resource?: Resource): Mw =>
  async (c, next) => {
    const auth = c.get('auth');
    if (!auth) throw new ApiException(401, 'auth.unauthenticated');
    if (!can({ id: auth.user.id, role: auth.user.role }, action, resource))
      throw new ApiException(403, 'auth.forbidden');
    return next();
  };
