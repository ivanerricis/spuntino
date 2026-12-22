import { Hono, type Context } from 'hono';
import { overtureRegionsRequest, type OvertureStatusDto } from '@shared/overture';
import { audit, type AuditAction } from '../audit/audit';
import { requestInfo, type AuthDeps } from '../auth/context';
import { can } from '../authz/can';
import { assertElevated, requireAuth } from '../authz/middleware';
import type { AppEnv } from '../http/env';
import { ApiException } from '../http/errors';
import { parseBody } from '../http/validate';
import type { OvertureService } from '../overture/service';

type C = Context<AppEnv>;

/**
 * Extra venues from Overture Maps: admin only. Reading needs the admin role; picking regions or asking for a
 * refresh also needs a fresh re-authentication (like the map settings), and both go to the audit log.
 */
export function createOvertureRoutes({ db, config, now }: AuthDeps, service: OvertureService) {
  const r = new Hono<AppEnv>();
  r.use('*', requireAuth);

  const me = (c: C) => c.get('auth')!;
  const check = (c: C, action: 'audit.read' | 'maps.configure') => {
    const auth = me(c);
    if (!can({ id: auth.user.id, role: auth.user.role }, action)) throw new ApiException(403, 'auth.forbidden');
    if (action === 'maps.configure') assertElevated(auth, now());
  };
  const log = (c: C, action: AuditAction, metadata: Record<string, unknown>) =>
    audit(db, {
      actorId: me(c).user.id,
      action,
      targetType: 'overture',
      ipPrefix: requestInfo(c, config).prefix,
      metadata,
      at: now(),
    });

  r.get('/', async (c) => {
    check(c, 'audit.read');
    return c.json<OvertureStatusDto>(await service.status());
  });

  r.put('/regions', async (c) => {
    check(c, 'maps.configure');
    const body = await parseBody(c, overtureRegionsRequest);
    const before = new Set((await service.status()).regions.map((x) => x.code));
    const next = new Set(body.regions);
    await service.setRegions(body.regions);
    const added = body.regions.filter((x) => !before.has(x));
    const removed = [...before].filter((x) => !next.has(x));
    if (added.length || removed.length) await log(c, 'overture.regions_changed', { added, removed });
    return c.json<OvertureStatusDto>(await service.status());
  });

  r.post('/refresh', async (c) => {
    check(c, 'maps.configure');
    service.syncInBackground();
    await log(c, 'overture.refresh_requested', {});
    return c.json<OvertureStatusDto>(await service.status(), 202);
  });

  return r;
}
