import { lt } from 'drizzle-orm';
import type { Database } from '../db/client';
import { auditLog } from '../db/schema';

export type AuditAction =
  | 'auth.login'
  | 'auth.login_locked'
  | 'auth.2fa_enabled'
  | 'auth.2fa_disabled'
  | 'auth.2fa_replaced'
  | 'auth.2fa_failed'
  | 'auth.recovery_code_used'
  | 'auth.recovery_codes_regenerated'
  | 'auth.password_changed'
  | 'auth.password_reset'
  | 'auth.password_reset_requested'
  | 'auth.password_reset_email'
  | 'auth.email_added'
  | 'auth.email_verified'
  | 'email.configured'
  | 'email.test_sent'
  | 'auth.reauth'
  | 'auth.sessions_revoked'
  | 'user.create'
  | 'user.role_changed'
  | 'user.storage_limit_changed'
  | 'user.disabled'
  | 'user.enabled'
  | 'user.2fa_reset'
  | 'user.deletion_requested'
  | 'user.deletion_cancelled'
  | 'user.purged'
  | 'user.data_exported'
  | 'places.admin_view'
  | 'maps.configured'
  | 'overture.regions_changed'
  | 'overture.refresh_requested'
  | 'backup.created'
  | 'backup.failed'
  | 'backup.copied'
  | 'backup.restore_tested'
  | 'backup.settings_changed'
  | 'backup.downloaded'
  | 'backup.restored'
  | 'backup.restore_failed'
  | 'backup.destination_created'
  | 'backup.destination_changed'
  | 'backup.destination_deleted'
  | 'backup.destination_tested'
  | 'update.requested'
  | 'update.completed'
  | 'update.failed'
  | 'update.settings_changed'
  | 'category.created'
  | 'category.updated'
  | 'category.archived'
  | 'category.deleted'
  | 'category.places_moved'
  | 'category.reordered'
  | 'profile.updated';

export interface AuditEntry {
  actorId: string | null;
  action: AuditAction;
  targetType?: string | null;
  targetId?: string | null;
  ipPrefix?: string | null;
  result?: 'ok' | 'denied' | 'error';
  /** Small and free of secrets: never passwords, codes, tokens. */
  metadata?: Record<string, unknown> | null;
  at?: Date;
}

/** Append-only: this is the only writer of audit_log, together with the retention job below. */
export async function audit(db: Pick<Database, 'insert'>, entry: AuditEntry): Promise<void> {
  await db.insert(auditLog).values({
    actorId: entry.actorId,
    action: entry.action,
    targetType: entry.targetType ?? null,
    targetId: entry.targetId ?? null,
    ipPrefix: entry.ipPrefix ?? null,
    result: entry.result ?? 'ok',
    metadata: entry.metadata ?? null,
    ...(entry.at ? { at: entry.at } : {}),
  });
}

export async function purgeAuditOlderThan(db: Database, days = 90, now: Date = new Date()): Promise<number> {
  const rows = await db
    .delete(auditLog)
    .where(lt(auditLog.at, new Date(now.getTime() - days * 86_400_000)))
    .returning({ id: auditLog.id });
  return rows.length;
}
