import { Hono, type Context } from 'hono';
import { updateSettingsRequest, type UpdateOverview } from '@shared/updates';
import { audit, type AuditAction } from '../audit/audit';
import { requestInfo, type AuthDeps } from '../auth/context';
import { can } from '../authz/can';
import { assertElevated, requireAuth } from '../authz/middleware';
import type { AppEnv } from '../http/env';
import { ApiException } from '../http/errors';
import { parseBody } from '../http/validate';
import { UpdateBusyError, type UpdateService } from '../updater';

type C = Context<AppEnv>;

/**
 * Update from the admin panel: admin only. Reading needs the admin role; starting an update or changing the
 * schedule also a fresh re-authentication, and both go to the audit log.
 */
export function createUpdateRoutes({ db, config, now }: AuthDeps, service: UpdateService) {
  const r = new Hono<AppEnv>();
  r.use('*', requireAuth);

  const me = (c: C) => c.get('auth')!;
  const check = (c: C, elevated: boolean) => {
    const auth = me(c);
    if (!can({ id: auth.user.id, role: auth.user.role }, 'update.start')) throw new ApiException(403, 'auth.forbidden');
    if (elevated) assertElevated(auth, now());
  };
  const log = (c: C, action: AuditAction, metadata: Record<string, unknown>) =>
    audit(db, {
      actorId: me(c).user.id,
      action,
      targetType: 'update',
      ipPrefix: requestInfo(c, config).prefix,
      metadata,
      at: now(),
    });

  r.get('/', async (c) => {
    check(c, false);
    return c.json<UpdateOverview>(await service.overview());
  });

  // Changes nothing on the server: no re-authentication. A failed check is an error, never "up to date".
  r.post('/check', async (c) => {
    check(c, false);
    const ok = await service.checkNow();
    if (ok === null) throw new ApiException(404, 'not_found');
    if (!ok) throw new ApiException(503, 'update_check_failed');
    return c.json<UpdateOverview>(await service.overview());
  });

  r.post('/run', async (c) => {
    check(c, true);
    try {
      await service.request(me(c).user.id);
    } catch (err) {
      if (err instanceof UpdateBusyError)
        throw new ApiException(409, err.reason === 'busy' ? 'update_busy' : 'update_unavailable');
      throw err;
    }
    const overview = await service.overview();
    await log(c, 'update.requested', { trigger: 'manual', version: overview.available?.version ?? null });
    return c.json<UpdateOverview>(overview, 202);
  });

  r.put('/settings', async (c) => {
    check(c, true);
    const body = await parseBody(c, updateSettingsRequest);
    const before = await service.loadSettings();
    await service.saveSettings(body);
    const changed = (Object.keys(body) as Array<keyof typeof body>).filter((k) => body[k] !== before[k]);
    await log(c, 'update.settings_changed', { changed });
    return c.json<UpdateOverview>(await service.overview());
  });

  return r;
}
