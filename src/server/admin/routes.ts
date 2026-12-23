import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { and, count, desc, eq, gte, ilike, inArray, isNotNull, isNull, lt, ne, or, sql, type SQL } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import {
  ACCOUNT_DELETION_DAYS,
  AUDIT_PAGE_SIZE,
  adminUserListQuery,
  auditQuery,
  createUserRequest,
  mapSettingsRequest,
  reset2faRequest,
  updateUserRequest,
  type AdminPlaceDto,
  type AdminSummary,
  type AdminUserDto,
  type AdminUserList,
  type AdminUserPlaces,
  type AuditEntryDto,
  type AuditPage,
  type MapSettingsDto,
  type TemporaryPasswordResponse,
} from '@shared/admin';
import { fromHalves } from '@shared/visits';
import { audit, type AuditAction } from '../audit/audit';
import { requestInfo, type AuthDeps } from '../auth/context';
import { hashPassword } from '../auth/password';
import { deleteAllSessions } from '../auth/sessions';
import { keys, resetKey } from '../auth/throttle';
import { generateTemporaryPassword } from '../auth/users';
import { can, type Action } from '../authz/can';
import { assertElevated, requireAuth } from '../authz/middleware';
import type { Database } from '../db/client';
import {
  appSettings,
  auditLog,
  backupCopies,
  backupRuns,
  categories,
  placePhotos,
  placeVisits,
  places,
  recoveryCodes,
  totpCredentials,
  users,
} from '../db/schema';
import { invalidateTokens } from '../email/tokens';
import type { AppEnv } from '../http/env';
import { ApiException, dbErrorCode } from '../http/errors';
import { parseBody, parseQuery } from '../http/validate';
import { tileOrigin } from '../maps/csp';
import { idParam as uuidParam, UUID } from '../places/dto';
import type { UpdateChecker } from '../updates';

type C = Context<AppEnv>;
const DAY_MS = 86_400_000;
/** toISOString() of a year 0001-9999. */
const CURSOR_DATE = /^(?!0000)\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/**
 * Administration API (docs/analisi.md §7): users, read-only places of a user, audit log, maps, summary.
 * Every change needs a fresh re-authentication and is written to the audit log.
 * An admin cannot lock themselves out from here (no self-disable, self-demotion or self-deletion),
 * and the last active admin can never be removed.
 */
export function createAdminRoutes({ db, config, now }: AuthDeps, updates?: UpdateChecker) {
  const r = new Hono<AppEnv>();
  r.use('*', requireAuth);

  const me = (c: C) => c.get('auth')!;
  /** PostgreSQL accepts UUIDs in any case: normalized, so that comparing them with the caller's id is safe. */
  const idParam = (c: C) => (c.req.param('id') ?? '').toLowerCase();
  /** Permission + elevation for a change. */
  const allow = (c: C, action: Action) => {
    const auth = me(c);
    if (!can({ id: auth.user.id, role: auth.user.role }, action)) throw new ApiException(403, 'auth.forbidden');
    assertElevated(auth, now());
  };
  const log = (c: C, action: AuditAction, targetId: string | null, metadata?: Record<string, unknown>) =>
    audit(db, {
      actorId: me(c).user.id,
      action,
      targetType: targetId ? 'user' : null,
      targetId,
      ipPrefix: requestInfo(c, config).prefix,
      metadata: metadata ?? null,
      at: now(),
    });

  // ─── Users ────────────────────────────────────────────────────────────────
  async function loadUsers(where: SQL | undefined, selfId: string): Promise<AdminUserDto[]> {
    const rows = await db
      .select({
        u: users,
        has2fa: sql<boolean>`${totpCredentials.confirmedAt} IS NOT NULL`,
        places: sql<number>`(SELECT count(*)::int FROM ${places} p WHERE p.user_id = ${users.id} AND p.deleted_at IS NULL)`,
      })
      .from(users)
      .leftJoin(totpCredentials, eq(totpCredentials.userId, users.id))
      .where(where)
      .orderBy(users.username);
    return rows.map(({ u, has2fa, places: n }) => ({
      id: u.id,
      username: u.username,
      role: u.role,
      status: u.status,
      displayName: u.displayName,
      has2fa: !!has2fa,
      email: u.email,
      emailVerified: u.emailVerifiedAt !== null,
      mustChangePassword: u.mustChangePassword,
      lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
      createdAt: u.createdAt.toISOString(),
      purgeAfter: u.purgeAfter?.toISOString() ?? null,
      places: Number(n),
      isSelf: u.id === selfId,
    }));
  }
  async function oneUser(id: string, selfId: string): Promise<AdminUserDto> {
    const [u] = await loadUsers(eq(users.id, uuidParam(id)), selfId);
    if (!u) throw new ApiException(404, 'not_found');
    return u;
  }
  const notSelf = (c: C, id: string) => {
    if (me(c).user.id === id) throw new ApiException(409, 'self_action');
  };

  r.get('/users', async (c) => {
    allowRead(c);
    const q = parseQuery(c, adminUserListQuery);
    const conds: SQL[] = [];
    if (q.q) {
      const like = `%${q.q.replace(/[%_\\]/g, '\\$&')}%`;
      conds.push(or(ilike(users.username, like), ilike(users.displayName, like))!);
    }
    if (q.status) conds.push(eq(users.status, q.status));
    return c.json<AdminUserList>({ items: await loadUsers(conds.length ? and(...conds) : undefined, me(c).user.id) });
  });

  r.get('/users/:id', async (c) => {
    allowRead(c);
    return c.json(await oneUser(idParam(c), me(c).user.id));
  });

  r.post('/users', async (c) => {
    allow(c, 'user.create');
    const body = await parseBody(c, createUserRequest);
    const email = body.email ?? null;
    const emailTaken = () =>
      new ApiException(409, 'auth.email_taken', { fields: { email: 'auth.errors.email_taken' } });
    if (email !== null) {
      const [other] = await db.select({ id: users.id }).from(users).where(eq(users.email, email));
      if (other) throw emailTaken();
    }
    const temporaryPassword = generateTemporaryPassword();
    const [row] = await db
      .insert(users)
      .values({
        username: body.username,
        email,
        passwordHash: await hashPassword(temporaryPassword),
        role: body.role,
        mustChangePassword: true,
        // Admins must set up 2FA at their first login; users get the reminder instead.
        mustSetup2fa: body.role === 'admin',
      })
      // Only the username: a clash on the address (a race with the check above) is a different error.
      .onConflictDoNothing({ target: users.username })
      .returning({ id: users.id })
      .catch((err: unknown) => {
        throw dbErrorCode(err) === '23505' ? emailTaken() : err;
      });
    if (!row) throw new ApiException(409, 'user_exists', { fields: { username: 'admin.errors.username_taken' } });
    await log(c, 'user.create', row.id, { role: body.role });
    return c.json<TemporaryPasswordResponse>({ user: await oneUser(row.id, me(c).user.id), temporaryPassword }, 201);
  });

  r.patch('/users/:id', async (c) => {
    const id = idParam(c);
    const body = await parseBody(c, updateUserRequest);
    allow(c, body.role ? 'user.change_role' : 'user.disable');
    const target = await oneUser(id, me(c).user.id);
    notSelf(c, id);
    if (target.status === 'pending_deletion') throw new ApiException(409, 'self_action');
    const patch: Partial<typeof users.$inferInsert> = {};
    if (body.role && body.role !== target.role) {
      patch.role = body.role;
      // A new admin must have 2FA: forced at the next login if missing.
      if (body.role === 'admin' && !target.has2fa) patch.mustSetup2fa = true;
    }
    if (body.status && body.status !== target.status) patch.status = body.status;
    if (Object.keys(patch).length) {
      await db.transaction(async (tx) => {
        if (patch.role === 'user' || patch.status === 'disabled') await assertNotLastAdmin(tx, id);
        const [changed] = await tx
          .update(users)
          .set(patch)
          // A deletion requested in the meantime wins.
          .where(and(eq(users.id, id), ne(users.status, 'pending_deletion')))
          .returning({ id: users.id });
        if (!changed) throw new ApiException(409, 'self_action');
        // Session lifetimes depend on the role; a disabled account must be out at once.
        await deleteAllSessions(tx, id);
      });
      if (patch.role) await log(c, 'user.role_changed', id, { from: target.role, to: patch.role });
      if (patch.status) await log(c, patch.status === 'disabled' ? 'user.disabled' : 'user.enabled', id);
    }
    return c.json(await oneUser(id, me(c).user.id));
  });

  r.post('/users/:id/reset-password', async (c) => {
    allow(c, 'user.reset_password');
    const id = idParam(c);
    await oneUser(id, me(c).user.id); // 404 for an unknown id
    notSelf(c, id); // own password: Settings → Security
    const temporaryPassword = generateTemporaryPassword();
    const passwordHash = await hashPassword(temporaryPassword);
    await db.transaction(async (tx) => {
      await tx
        .update(users)
        .set({ passwordHash, mustChangePassword: true, passwordChangedAt: now(), pendingEmail: null })
        .where(eq(users.id, id));
      await deleteAllSessions(tx, id);
      await invalidateTokens(tx, id, 'reset_password', now());
      await invalidateTokens(tx, id, 'verify_email', now());
    });
    await resetKey(db, keys.loginUser(id));
    await log(c, 'auth.password_reset', id, { via: 'admin' });
    return c.json<TemporaryPasswordResponse>({ user: await oneUser(id, me(c).user.id), temporaryPassword });
  });

  r.post('/users/:id/reset-2fa', async (c) => {
    allow(c, 'user.reset_2fa');
    const id = idParam(c);
    const body = await parseBody(c, reset2faRequest);
    const target = await oneUser(id, me(c).user.id);
    notSelf(c, id);
    await db.transaction(async (tx) => {
      // The account first, like the other 2FA writes: two at once wait for each other instead of deadlocking.
      // Admins must configure it again at their next login; users may (reminder).
      await tx
        .update(users)
        .set({ mustSetup2fa: target.role === 'admin' })
        .where(eq(users.id, id));
      await tx.delete(totpCredentials).where(eq(totpCredentials.userId, id));
      await tx.delete(recoveryCodes).where(eq(recoveryCodes.userId, id));
      await deleteAllSessions(tx, id);
    });
    await log(c, 'user.2fa_reset', id, { reason: body.reason });
    return c.json(await oneUser(id, me(c).user.id));
  });

  r.post('/users/:id/delete', async (c) => {
    allow(c, 'user.delete');
    const id = idParam(c);
    const target = await oneUser(id, me(c).user.id);
    notSelf(c, id); // own account: Profile → delete account
    if (target.status === 'pending_deletion') return c.json(target);
    const t = now();
    await scheduleAccountDeletion(db, id, t);
    await log(c, 'user.deletion_requested', id, { via: 'admin', purgeAfter: purgeDate(t).toISOString() });
    return c.json(await oneUser(id, me(c).user.id));
  });

  r.post('/users/:id/cancel-deletion', async (c) => {
    allow(c, 'user.delete');
    const id = idParam(c);
    const target = await oneUser(id, me(c).user.id);
    if (target.status !== 'pending_deletion') return c.json(target);
    await db
      .update(users)
      // An account that was disabled stays disabled: enabling it is a separate decision.
      .set({
        status: sql`coalesce(${users.statusBeforeDeletion}, 'active')`,
        statusBeforeDeletion: null,
        deletionRequestedAt: null,
        purgeAfter: null,
      })
      .where(and(eq(users.id, id), eq(users.status, 'pending_deletion')));
    await log(c, 'user.deletion_cancelled', id);
    return c.json(await oneUser(id, me(c).user.id));
  });

  /** Read-only list of a user's places (trash excluded). Every view is audited. */
  r.get('/users/:id/places', async (c) => {
    allowRead(c);
    const id = idParam(c);
    const user = await oneUser(id, me(c).user.id);
    const rows = await db
      .select({
        p: places,
        categoryKey: categories.nameKey,
        categoryName: categories.name,
        categoryNameEn: categories.nameEn,
        photos: sql<number>`(SELECT count(*)::int FROM ${placePhotos} ph WHERE ph.place_id = ${places.id}) + (SELECT count(*)::int FROM ${placeVisits} pv WHERE pv.place_id = ${places.id} AND pv.receipt_key IS NOT NULL)`,
      })
      .from(places)
      .innerJoin(categories, eq(categories.id, places.categoryId))
      .where(and(eq(places.userId, id), isNull(places.deletedAt)))
      .orderBy(desc(places.createdAt));
    const items: AdminPlaceDto[] = rows.map(({ p, categoryKey, categoryName, categoryNameEn, photos }) => ({
      id: p.id,
      name: p.name,
      categoryKey,
      categoryName,
      categoryNameEn,
      status: p.status,
      rating: p.rating === null ? null : fromHalves(p.rating),
      city: p.city,
      address: p.address,
      review: p.notes,
      visitedOn: p.visitedOn,
      photos: Number(photos),
      createdAt: p.createdAt.toISOString(),
    }));
    if (user.id !== me(c).user.id) await log(c, 'places.admin_view', id, { places: items.length });
    return c.json<AdminUserPlaces>({ user, items });
  });

  // ─── Audit log ────────────────────────────────────────────────────────────
  r.get('/audit', async (c) => {
    allowRead(c);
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

  // ─── Maps ─────────────────────────────────────────────────────────────────
  const readMaps = async (): Promise<MapSettingsDto> => {
    const [s] = await db.select().from(appSettings).where(eq(appSettings.id, 1));
    if (!s) throw new ApiException(500, 'internal_error');
    return {
      tileUrl: s.mapTileUrl,
      attribution: s.mapAttribution,
      geocoderUrl: s.geocoderUrl,
      suggestUrl: s.suggestUrl,
      geocodingEnabled: s.geocodingEnabled,
    };
  };
  r.get('/settings/maps', async (c) => {
    allowRead(c);
    return c.json(await readMaps());
  });
  r.put('/settings/maps', async (c) => {
    allow(c, 'maps.configure');
    const body = await parseBody(c, mapSettingsRequest);
    // The tile origin goes into the CSP img-src: anything the CSP builder refuses is refused here too.
    if (!tileOrigin(body.tileUrl)) {
      throw new ApiException(400, 'validation', { fields: { tileUrl: 'admin.errors.https_required' } });
    }
    const before = await readMaps();
    await db
      .update(appSettings)
      .set({
        mapTileUrl: body.tileUrl,
        mapAttribution: body.attribution,
        geocoderUrl: body.geocoderUrl.replace(/\/+$/, ''),
        suggestUrl: body.suggestUrl.replace(/\/+$/, ''),
        geocodingEnabled: body.geocodingEnabled,
      })
      .where(eq(appSettings.id, 1));
    const after = await readMaps();
    const changed = (Object.keys(after) as (keyof MapSettingsDto)[]).filter((k) => after[k] !== before[k]);
    if (changed.length) await log(c, 'maps.configured', null, { changed });
    return c.json(after);
  });

  // ─── Summary ──────────────────────────────────────────────────────────────
  r.get('/summary', async (c) => {
    allowRead(c);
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

  /** Reading the admin area needs no re-authentication, only the admin role. */
  function allowRead(c: C) {
    const auth = me(c);
    if (!can({ id: auth.user.id, role: auth.user.role }, 'audit.read')) throw new ApiException(403, 'auth.forbidden');
  }

  return r;
}

export const purgeDate = (t: Date) => new Date(t.getTime() + ACCOUNT_DELETION_DAYS * DAY_MS);

/**
 * The last active admin can never be demoted, disabled or deleted. Locks the active admins, always in the same order,
 * so two requests at the same moment cannot both count the other one. Call it in the transaction that makes the change.
 */
export async function assertNotLastAdmin(tx: Pick<Database, 'select'>, id: string): Promise<void> {
  const admins = await tx
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.role, 'admin'), eq(users.status, 'active')))
    .orderBy(users.id)
    .for('update');
  if (admins.length === 1 && admins[0]!.id === id) throw new ApiException(409, 'last_admin');
}

/** Disables the account now (sessions revoked) and schedules its purge; used by admins and by the user. */
export async function scheduleAccountDeletion(db: Database, id: string, t: Date): Promise<Date> {
  const after = purgeDate(t);
  await db.transaction(async (tx) => {
    await assertNotLastAdmin(tx, id);
    await tx
      .update(users)
      .set({
        status: 'pending_deletion',
        statusBeforeDeletion: sql`${users.status}`,
        deletionRequestedAt: t,
        purgeAfter: after,
      })
      .where(and(eq(users.id, id), ne(users.status, 'pending_deletion')));
    await deleteAllSessions(tx, id);
  });
  return after;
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
