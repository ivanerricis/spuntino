import { and, desc, eq, ilike, isNull, ne, or, sql, type SQL } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import {
  adminUserListQuery,
  createUserRequest,
  reset2faRequest,
  storageLimitRequest,
  updateUserRequest,
  type AdminPlaceDto,
  type AdminUserDto,
  type AdminUserList,
  type AdminUserPlaces,
  type TemporaryPasswordResponse,
} from '@shared/admin';
import { fromHalves } from '@shared/visits';
import type { AuthDeps } from '../auth/context';
import { hashPassword } from '../auth/password';
import { deleteAllSessions } from '../auth/sessions';
import { keys, resetKey } from '../auth/throttle';
import { generateTemporaryPassword, temporaryPasswordExpiry } from '../auth/users';
import { categories, placePhotos, placeVisits, places, recoveryCodes, totpCredentials, users } from '../db/schema';
import type { EmailService } from '../email/service';
import { invalidateTokens } from '../email/tokens';
import type { AppEnv } from '../http/env';
import { ApiException, dbErrorCode } from '../http/errors';
import { parseBody, parseQuery } from '../http/validate';
import { idParam as uuidParam } from '../places/dto';
import { adminContext } from './context';
import { assertNotLastAdmin, purgeDate, scheduleAccountDeletion } from './accounts';

type C = Context<AppEnv>;

/** Accounts, and the read-only places of a user. */
export function createUserRoutes(deps: AuthDeps, mail: EmailService) {
  const { me, allow, log } = adminContext(deps);
  const { db, now } = deps;
  const r = new Hono<AppEnv>();

  /** PostgreSQL accepts UUIDs in any case: normalized, so that comparing them with the caller's id is safe. */
  const idParam = (c: C) => (c.req.param('id') ?? '').toLowerCase();

  async function loadUsers(where: SQL | undefined, selfId: string): Promise<AdminUserDto[]> {
    const rows = await db
      .select({
        u: users,
        has2fa: sql<boolean>`${totpCredentials.confirmedAt} IS NOT NULL`,
        places: sql<number>`(SELECT count(*)::int FROM ${places} p WHERE p.user_id = ${users.id} AND p.deleted_at IS NULL)`,
        photoBytes: sql<string>`(SELECT coalesce(sum(ph.size_bytes), 0) FROM ${placePhotos} ph JOIN ${places} p ON p.id = ph.place_id WHERE p.user_id = ${users.id})`,
        receiptBytes: sql<string>`(SELECT coalesce(sum(v.receipt_size), 0) FROM ${placeVisits} v JOIN ${places} p ON p.id = v.place_id WHERE p.user_id = ${users.id})`,
      })
      .from(users)
      .leftJoin(totpCredentials, eq(totpCredentials.userId, users.id))
      .where(where)
      .orderBy(users.username);
    return rows.map(({ u, has2fa, places: n, photoBytes, receiptBytes }) => ({
      id: u.id,
      username: u.username,
      role: u.role,
      status: u.status,
      displayName: u.displayName,
      has2fa: !!has2fa,
      email: u.email,
      emailVerified: u.emailVerifiedAt !== null,
      mustChangePassword: u.mustChangePassword,
      temporaryPasswordExpired:
        u.mustChangePassword && u.temporaryPasswordExpiresAt !== null && u.temporaryPasswordExpiresAt <= now(),
      lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
      createdAt: u.createdAt.toISOString(),
      purgeAfter: u.purgeAfter?.toISOString() ?? null,
      places: Number(n),
      storageUsedBytes: Number(photoBytes) + Number(receiptBytes),
      storageLimitMb: u.storageLimitMb,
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
    allow(c, 'audit.read');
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
    allow(c, 'audit.read');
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
        temporaryPasswordExpiresAt: temporaryPasswordExpiry(now()),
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
        .set({
          passwordHash,
          mustChangePassword: true,
          temporaryPasswordExpiresAt: temporaryPasswordExpiry(now()),
          passwordChangedAt: now(),
          pendingEmail: null,
        })
        .where(eq(users.id, id));
      await deleteAllSessions(tx, id);
      await invalidateTokens(tx, id, 'reset_password', now());
      await invalidateTokens(tx, id, 'verify_email', now());
    });
    await resetKey(db, keys.loginUser(id));
    await log(c, 'auth.password_reset', id, { via: 'admin' });
    mail.securityNotice('password_reset_admin', id);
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
    if (target.has2fa) mail.securityNotice('totp_reset', id);
    return c.json(await oneUser(id, me(c).user.id));
  });

  /** A lower limit deletes nothing: it only stops new photos and receipts. Allowed on one's own account too. */
  r.put('/users/:id/storage-limit', async (c) => {
    allow(c, 'user.set_storage_limit');
    const id = idParam(c);
    const { limitMb } = await parseBody(c, storageLimitRequest);
    const target = await oneUser(id, me(c).user.id);
    if (target.storageLimitMb !== limitMb) {
      await db.update(users).set({ storageLimitMb: limitMb }).where(eq(users.id, id));
      await log(c, 'user.storage_limit_changed', id, { from: target.storageLimitMb, to: limitMb });
    }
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
    allow(c, 'audit.read');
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

  return r;
}
