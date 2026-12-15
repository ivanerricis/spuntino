import { Hono, type MiddlewareHandler } from 'hono';
import { describe, expect, it } from 'vitest';
import type { AuthState } from '../auth/types';
import type { AppEnv } from '../http/env';
import { ApiException, exceptionResponse } from '../http/errors';
import { requireAuth, requireCan, requireElevated, requireRole } from './middleware';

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

  it('requireRole: admin only', async () => {
    const mw = requireRole('admin');
    expect(await call(appWith(null, mw))).toEqual([401, 'auth.unauthenticated']);
    expect(await call(appWith(state({ step: 'setup_2fa', role: 'admin' }), mw))).toEqual([403, 'auth.step_required']);
    expect(await call(appWith(state(), mw))).toEqual([403, 'auth.forbidden']);
    expect(await call(appWith(state({ role: 'admin' }), mw))).toEqual([200, 'ok']);
  });

  it('requireElevated: needs an unexpired elevation', async () => {
    const mw = requireElevated(() => NOW);
    expect(await call(appWith(null, mw))).toEqual([401, 'auth.unauthenticated']);
    expect(await call(appWith(state(), mw))).toEqual([403, 'auth.reauth_required']);
    expect(await call(appWith(state({ elevatedUntil: new Date(NOW.getTime() - 1) }), mw))).toEqual([
      403,
      'auth.reauth_required',
    ]);
    expect(await call(appWith(state({ elevatedUntil: new Date(NOW.getTime() + 1000) }), mw))).toEqual([200, 'ok']);
  });

  it('requireCan: delegates to can()', async () => {
    expect(await call(appWith(null, requireCan('audit.read')))).toEqual([401, 'auth.unauthenticated']);
    expect(await call(appWith(state(), requireCan('audit.read')))).toEqual([403, 'auth.forbidden']);
    expect(await call(appWith(state({ role: 'admin' }), requireCan('audit.read')))).toEqual([200, 'ok']);
    expect(await call(appWith(state(), requireCan('place.update', { ownerId: 'u1' })))).toEqual([200, 'ok']);
    expect(await call(appWith(state(), requireCan('place.update', { ownerId: 'other' })))).toEqual([
      403,
      'auth.forbidden',
    ]);
  });
});
