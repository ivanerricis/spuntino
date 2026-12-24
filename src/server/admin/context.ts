import type { Context } from 'hono';
import { audit, type AuditAction } from '../audit/audit';
import { requestInfo, type AuthDeps } from '../auth/context';
import type { Action } from '../authz/can';
import { authorize } from '../authz/middleware';
import type { AppEnv } from '../http/env';

type C = Context<AppEnv>;

/** What every route of the admin area needs: who is calling, the permission check and the audit log. */
export function adminContext({ db, config, now }: AuthDeps) {
  const me = (c: C) => c.get('auth')!;
  return {
    me,
    allow: (c: C, action: Action) => authorize(me(c), action, now()),
    log: (c: C, action: AuditAction, targetId: string | null, metadata?: Record<string, unknown>) =>
      audit(db, {
        actorId: me(c).user.id,
        action,
        targetType: targetId ? 'user' : null,
        targetId,
        ipPrefix: requestInfo(c, config).prefix,
        metadata: metadata ?? null,
        at: now(),
      }),
  };
}
