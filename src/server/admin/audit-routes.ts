import { and, desc, eq, ilike, inArray, lt, or, type SQL } from 'drizzle-orm';
import { Hono } from 'hono';
import { AUDIT_PAGE_SIZE, auditQuery, type AuditEntryDto, type AuditPage } from '@shared/admin';
import { audit } from '../audit/audit';
import type { AuthDeps } from '../auth/context';
import { auditLog, users } from '../db/schema';
import type { AppEnv } from '../http/env';
import { ApiException } from '../http/errors';
import { parseQuery } from '../http/validate';
import { UUID } from '../places/dto';
import { adminContext } from './context';

/** toISOString() of a year 0001-9999. */
const CURSOR_DATE = /^(?!0000)\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/** The audit log. */
export function createAuditRoutes(deps: AuthDeps) {
  const { allow } = adminContext(deps);
  const { db } = deps;
  const r = new Hono<AppEnv>();

  r.get('/audit', async (c) => {
    allow(c, 'audit.read');
    const q = parseQuery(c, auditQuery);
    const conds: SQL[] = [];
    if (q.action) {
      conds.push(q.action.endsWith('.') ? ilike(auditLog.action, `${q.action}%`) : eq(auditLog.action, q.action));
    }
    if (q.result) conds.push(eq(auditLog.result, q.result));
    if (q.user) {
      const [u] = await db.select({ id: users.id }).from(users).where(eq(users.username, q.user));
      if (!u) return c.json<AuditPage>({ items: [], nextCursor: null });
      conds.push(or(eq(auditLog.actorId, u.id), and(eq(auditLog.targetType, 'user'), eq(auditLog.targetId, u.id)))!);
    }
    if (q.before) {
      const [at, cid] = q.before.split('_');
      const when = new Date(at ?? '');
      // Only the form the server writes: JavaScript also reads years that PostgreSQL refuses.
      if (!CURSOR_DATE.test(at ?? '') || Number.isNaN(when.getTime()) || !cid || !UUID.test(cid)) {
        throw new ApiException(400, 'validation', { fields: { before: 'auth.errors.invalid' } });
      }
      conds.push(or(lt(auditLog.at, when), and(eq(auditLog.at, when), lt(auditLog.id, cid)))!);
    }
    const rows = await db
      .select()
      .from(auditLog)
      .where(conds.length ? and(...conds) : undefined)
      .orderBy(desc(auditLog.at), desc(auditLog.id))
      .limit(AUDIT_PAGE_SIZE + 1);
    const page = rows.slice(0, AUDIT_PAGE_SIZE);
    const ids = new Set<string>();
    for (const e of page) {
      if (e.actorId) ids.add(e.actorId);
      if (e.targetType === 'user' && e.targetId) ids.add(e.targetId);
    }
    const names = new Map<string, string>();
    if (ids.size) {
      const found = await db
        .select({ id: users.id, username: users.username })
        .from(users)
        .where(inArray(users.id, [...ids]));
      for (const u of found) names.set(u.id, u.username);
    }
    const items: AuditEntryDto[] = page.map((e) => ({
      id: e.id,
      at: e.at.toISOString(),
      actor: e.actorId ? { id: e.actorId, username: names.get(e.actorId) ?? '—' } : null,
      action: e.action,
      targetType: e.targetType,
      targetId: e.targetId,
      targetLabel: e.targetType === 'user' && e.targetId ? (names.get(e.targetId) ?? null) : null,
      ipPrefix: e.ipPrefix,
      result: e.result as AuditEntryDto['result'],
      metadata: e.metadata ?? null,
    }));
    const last = page.at(-1);
    const nextCursor = rows.length > AUDIT_PAGE_SIZE && last ? `${last.at.toISOString()}_${last.id}` : null;
    return c.json<AuditPage>({ items, nextCursor });
  });

  return r;
}
