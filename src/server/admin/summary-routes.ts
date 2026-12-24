import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { and, count, desc, eq, gte, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import type { AdminSummary } from '@shared/admin';
import type { AuthDeps } from '../auth/context';
import {
  auditLog,
  backupCopies,
  backupRuns,
  placePhotos,
  placeVisits,
  places,
  totpCredentials,
  users,
} from '../db/schema';
import type { AppEnv } from '../http/env';
import type { UpdateChecker } from '../updates';
import { adminContext } from './context';

const DAY_MS = 86_400_000;

/** The numbers on the first page of the admin area. */
export function createSummaryRoutes(deps: AuthDeps, updates?: UpdateChecker) {
  const { allow } = adminContext(deps);
  const { db, config, now } = deps;
  const r = new Hono<AppEnv>();

  r.get('/summary', async (c) => {
    allow(c, 'audit.read');
    const byStatus = await db.select({ s: users.status, n: count() }).from(users).groupBy(users.status);
    const n = (s: string) => byStatus.find((r) => r.s === s)?.n ?? 0;
    const [admins] = await db
      .select({ n: count() })
      .from(users)
      .where(and(eq(users.role, 'admin'), eq(users.status, 'active')));
    const [without2fa] = await db
      .select({ n: count() })
      .from(users)
      .leftJoin(totpCredentials, eq(totpCredentials.userId, users.id))
      .where(and(eq(users.status, 'active'), isNull(totpCredentials.confirmedAt)));
    const [placeCounts] = await db
      .select({
        total: sql<number>`count(*) FILTER (WHERE ${places.deletedAt} IS NULL)::int`,
        visited: sql<number>`count(*) FILTER (WHERE ${places.deletedAt} IS NULL AND ${places.status} = 'visited')::int`,
        trashed: sql<number>`count(*) FILTER (WHERE ${places.deletedAt} IS NOT NULL)::int`,
      })
      .from(places);
    const [photos] = await db.select({ n: count() }).from(placePhotos);
    // Receipts are photos too: counted here (their bytes are already inside the uploads folder size).
    const [receipts] = await db.select({ n: count() }).from(placeVisits).where(isNotNull(placeVisits.receiptKey));
    const [failed] = await db
      .select({ n: count() })
      .from(auditLog)
      .where(
        and(
          gte(auditLog.at, new Date(now().getTime() - DAY_MS)),
          inArray(auditLog.action, ['auth.login', 'auth.reauth', 'auth.2fa_failed', 'auth.login_locked']),
          or(
            eq(auditLog.result, 'denied'),
            eq(auditLog.action, 'auth.login_locked'),
            eq(auditLog.action, 'auth.2fa_failed'),
          ),
        ),
      );
    const [entries] = await db.select({ n: count() }).from(auditLog).where(isNotNull(auditLog.id));
    const [lastRun] = await db
      .select({ id: backupRuns.id, status: backupRuns.status, at: backupRuns.startedAt })
      .from(backupRuns)
      .where(inArray(backupRuns.status, ['success', 'failed']))
      .orderBy(desc(backupRuns.startedAt))
      .limit(1);
    // A backup whose NAS copy failed is reported too: the second copy (3-2-1) is missing.
    const [failedCopy] = lastRun
      ? await db
          .select({ id: backupCopies.id })
          .from(backupCopies)
          .where(and(eq(backupCopies.runId, lastRun.id), eq(backupCopies.status, 'failed')))
          .limit(1)
      : [];
    return c.json<AdminSummary>({
      users: {
        active: n('active'),
        disabled: n('disabled'),
        pendingDeletion: n('pending_deletion'),
        admins: admins?.n ?? 0,
        without2fa: without2fa?.n ?? 0,
      },
      places: {
        total: placeCounts?.total ?? 0,
        visited: placeCounts?.visited ?? 0,
        trashed: placeCounts?.trashed ?? 0,
      },
      photos: { count: (photos?.n ?? 0) + (receipts?.n ?? 0), bytes: await folderSize(config.uploadsDir) },
      failedLogins24h: failed?.n ?? 0,
      auditEntries: entries?.n ?? 0,
      lastBackup:
        lastRun && lastRun.status !== 'running'
          ? {
              status: lastRun.status === 'success' && failedCopy ? 'copy_failed' : lastRun.status,
              at: lastRun.at.toISOString(),
            }
          : null,
      update: updates?.available() ?? null,
    });
  });

  return r;
}

/** Total size of the files under a folder (photos and avatars); 0 when it does not exist yet. */
async function folderSize(dir: string): Promise<number> {
  let total = 0;
  const walk = async (d: string) => {
    let entries;
    try {
      entries = await readdir(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) await walk(p);
      else if (e.isFile()) total += (await stat(p).catch(() => ({ size: 0 }))).size;
    }
  };
  await walk(dir);
  return total;
}
