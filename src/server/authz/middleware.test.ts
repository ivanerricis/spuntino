import { Hono, type MiddlewareHandler } from 'hono';
import { describe, expect, it } from 'vitest';
import type { AuthState } from '../auth/types';
import type { AppEnv } from '../http/env';
import { ApiException, exceptionResponse } from '../http/errors';
import type { Action } from './can';
import { authorize, requireAuth, requireCan } from './middleware';

const NOW = new Date('2026-12-14T10:00:00Z');

function state(over: Partial<AuthState> & { role?: 'user' | 'admin'; elevatedUntil?: Date | null } = {}): AuthState {
  return {
    sessionId: 's',
    user: {
      id: 'u1',
      username: 'mario',
      role: over.role ?? 'user',
      mustChangePassword: false,
      mustSetup2fa: false,
      last2faReminderAt: null,
    },
    session: { createdAt: NOW, absoluteExpiresAt: NOW, mfaVerifiedAt: NOW, elevatedUntil: over.elevatedUntil ?? null },
    totpConfirmed: false,
    step: over.step ?? 'done',
  };
}

function appWith(auth: AuthState | null, ...mw: MiddlewareHandler<AppEnv>[]) {
  const app = new Hono<AppEnv>();
  app.use(async (c, next) => {
    c.set('auth', auth);
    await next();
  });
  for (const m of mw) app.use(m);
  app.get('/x', (c) => c.text('ok'));
  app.onError((err, c) => (err instanceof ApiException ? exceptionResponse(c, err) : c.text('boom', 500)));
  return app;
}
const call = async (app: Hono<AppEnv>) => {
  const res = await app.request('/x');
  return [res.status, res.status === 200 ? 'ok' : ((await res.json()) as { error: { code: string } }).error.code];
};

describe('authz middlewares', () => {
  it('requireAuth: 401 without session, 403 until the login steps are done', async () => {
    expect(await call(appWith(null, requireAuth))).toEqual([401, 'auth.unauthenticated']);
    expect(await call(appWith(state({ step: 'totp' }), requireAuth))).toEqual([403, 'auth.step_required']);
    expect(await call(appWith(state(), requireAuth))).toEqual([200, 'ok']);
  });

  const inTime = new Date(NOW.getTime() + 1000);

  it('authorize: the role first, then the password typed again for the sensitive actions', () => {
    const code = (auth: AuthState | null, action: Action) => {
      try {
        return authorize(auth, action, NOW) === auth ? 'ok' : 'another session';
      } catch (err) {
        return (err as ApiException).code;
      }
    };
    expect(code(null, 'backup.read')).toBe('auth.unauthenticated');
    expect(code(state({ elevatedUntil: inTime }), 'backup.manage')).toBe('auth.forbidden');
    const admin = (elevatedUntil: Date | null) => state({ role: 'admin', elevatedUntil });
    expect(code(admin(null), 'backup.read')).toBe('ok');
    expect(code(admin(null), 'backup.manage')).toBe('auth.reauth_required');
    expect(code(admin(new Date(NOW.getTime() - 1)), 'backup.manage')).toBe('auth.reauth_required');
    expect(code(admin(inTime), 'backup.manage')).toBe('ok');
  });

  it('authorize: looks at the owner when there is one', () => {
    expect(authorize(state(), 'place.update', NOW, { ownerId: 'u1' }).user.id).toBe('u1');
    expect(() => authorize(state(), 'place.update', NOW, { ownerId: 'other' })).toThrow(ApiException);
  });

  it('requireCan: the same check for a whole router', async () => {
    const now = () => NOW;
    expect(await call(appWith(null, requireCan('audit.read', now)))).toEqual([401, 'auth.unauthenticated']);
    expect(await call(appWith(state(), requireCan('audit.read', now)))).toEqual([403, 'auth.forbidden']);
    expect(await call(appWith(state({ role: 'admin' }), requireCan('audit.read', now)))).toEqual([200, 'ok']);
    expect(await call(appWith(state({ role: 'admin' }), requireCan('update.start', now)))).toEqual([
      403,
      'auth.reauth_required',
    ]);
  });
});
