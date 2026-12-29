import { and, count, eq, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import {
  createCommonCategoryRequest,
  createPersonalCategoryRequest,
  movePlacesRequest,
  reorderCategoriesRequest,
  updateCommonCategoryRequest,
  updatePersonalCategoryRequest,
  type CategoriesResponse,
  type CategoryDto,
  type CategoryIcon,
} from '@shared/categories';
import { audit, type AuditAction } from '../audit/audit';
import { requireAuth, requireCan } from '../authz/middleware';
import { requestInfo, type AuthDeps } from '../auth/context';
import { categories, listPlaces, places } from '../db/schema';
import type { AppEnv } from '../http/env';
import { ApiException, dbErrorCode } from '../http/errors';
import { parseBody } from '../http/validate';
import { idParam } from '../places/dto';
import { normalizeForSearch } from '@shared/text';

type CategoryRow = typeof categories.$inferSelect;

const PERSONAL_SORT_BASE = 999;

/** "Caffè & Co" -> "caffe-co". */
export function slugify(name: string): string {
  const slug = normalizeForSearch(name)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 70)
    .replace(/-+$/g, '');
  return slug || 'categoria';
}

const dtoOf = (row: CategoryRow, placeCount: number): CategoryDto => ({
  id: row.id,
  parentId: row.parentId,
  kind: row.ownerId ? 'personal' : 'common',
  nameKey: row.nameKey,
  name: row.name,
  nameEn: row.nameEn,
  icon: row.icon as CategoryIcon,
  sortOrder: row.sortOrder,
  archived: row.archivedAt !== null,
  placeCount,
});

const label = (c: CategoryDto) => c.name ?? c.nameKey ?? '';
const sortDtos = (list: CategoryDto[]) =>
  list.sort((a, b) => a.sortOrder - b.sortOrder || label(a).localeCompare(label(b)) || a.id.localeCompare(b.id));

const invalid = (field: string, key: string) => new ApiException(400, 'validation', { fields: { [field]: key } });

export function createCategoryRoutes(deps: AuthDeps) {
  const { db, now, config } = deps;
  const user = new Hono<AppEnv>();
  const admin = new Hono<AppEnv>();
  user.use('*', requireAuth);
  admin.use('*', requireAuth, requireCan('category.common.manage', now));
  const me = (c: { get(k: 'auth'): AppEnv['Variables']['auth'] }) => c.get('auth')!.user.id;

  async function placeCounts(ids: string[], ownerId?: string): Promise<Map<string, number>> {
    if (ids.length === 0) return new Map();
    const conds: SQL[] = [inArray(places.categoryId, ids)];
    if (ownerId) conds.push(eq(places.userId, ownerId));
    const rows = await db
      .select({ id: places.categoryId, n: count() })
      .from(places)
      .where(and(...conds))
      .groupBy(places.categoryId);
    const counts = new Map(rows.map((x) => [x.id, x.n]));
    // The admin's count also takes the places of shared lists (only a number): they keep a category in use too.
    if (!ownerId) {
      const shared = await db
        .select({ id: listPlaces.categoryId, n: count() })
        .from(listPlaces)
        .where(inArray(listPlaces.categoryId, ids))
        .groupBy(listPlaces.categoryId);
      for (const x of shared) counts.set(x.id, (counts.get(x.id) ?? 0) + x.n);
    }
    return counts;
  }

  async function inLists(categoryId: string): Promise<number> {
    const [used] = await db.select({ n: count() }).from(listPlaces).where(eq(listPlaces.categoryId, categoryId));
    return used?.n ?? 0;
  }

  async function dtoWithCount(row: CategoryRow, ownerId?: string): Promise<CategoryDto> {
    return dtoOf(row, (await placeCounts([row.id], ownerId)).get(row.id) ?? 0);
  }

  /** Slug unique among the given owner's categories (common: owner null). */
  async function uniqueSlug(name: string, ownerId: string | null): Promise<string> {
    const base = slugify(name);
    const taken = new Set(
      (
        await db
          .select({ slug: categories.slug })
          .from(categories)
          .where(
            and(
              ownerId ? eq(categories.ownerId, ownerId) : isNull(categories.ownerId),
              sql`${categories.slug} LIKE ${`${base}%`}`,
            ),
          )
      ).map((x) => x.slug),
    );
    if (!taken.has(base)) return base;
    for (let n = 2; ; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
  }

  /** Inserts with a fresh slug, retrying if a concurrent request took the same one. */
  async function insertCategory(
    values: Omit<typeof categories.$inferInsert, 'slug'>,
    name: string,
    ownerId: string | null,
  ): Promise<CategoryRow> {
    for (let attempt = 0; ; attempt++) {
      try {
        const [row] = await db
          .insert(categories)
          .values({ ...values, slug: await uniqueSlug(name, ownerId) })
          .returning();
        return row!;
      } catch (err) {
        if (dbErrorCode(err) !== '23505' || attempt >= 4) throw err;
      }
    }
  }

  async function commonMacro(id: string): Promise<CategoryRow | undefined> {
    const [row] = await db
      .select()
      .from(categories)
      .where(and(eq(categories.id, id), isNull(categories.parentId), isNull(categories.ownerId)));
    return row;
  }

  const adminLog = (c: Context<AppEnv>, action: AuditAction, targetId: string, metadata: Record<string, unknown>) =>
    audit(db, {
      actorId: me(c),
      action,
      targetType: 'category',
      targetId,
      ipPrefix: requestInfo(c, config).prefix,
      metadata,
      at: now(),
    });

  // ─── User: GET /api/categories ────────────────────────────────────────────
  user.get('/', async (c) => {
    const userId = me(c);
    const rows = await db
      .select()
      .from(categories)
      .where(or(isNull(categories.ownerId), eq(categories.ownerId, userId)));
    const counts = await placeCounts(
      rows.map((x) => x.id),
      userId,
    );
    return c.json<CategoriesResponse>({ categories: sortDtos(rows.map((x) => dtoOf(x, counts.get(x.id) ?? 0))) });
  });

  // ─── User: personal categories ────────────────────────────────────────────
  async function ownPersonal(userId: string, id: string): Promise<CategoryRow> {
    const [row] = await db
      .select()
      .from(categories)
      .where(and(eq(categories.id, id), eq(categories.ownerId, userId)));
    if (!row) throw new ApiException(404, 'not_found');
    return row;
  }

  user.post('/personal', async (c) => {
    const userId = me(c);
    const body = await parseBody(c, createPersonalCategoryRequest);
    const parent = await commonMacro(body.parentId);
    if (!parent || parent.archivedAt) throw invalid('parentId', 'categories.errors.parent_invalid');
    const [{ top } = { top: PERSONAL_SORT_BASE }] = await db
      .select({ top: sql<number>`coalesce(max(${categories.sortOrder}), ${PERSONAL_SORT_BASE})::int` })
      .from(categories)
      .where(and(eq(categories.ownerId, userId), eq(categories.parentId, parent.id)));
    const row = await insertCategory(
      { parentId: parent.id, ownerId: userId, name: body.name, icon: body.icon, sortOrder: top + 1 },
      body.name,
      userId,
    );
    return c.json<CategoryDto>(dtoOf(row, 0), 201);
  });

  user.patch('/personal/:id', async (c) => {
    const userId = me(c);
    const current = await ownPersonal(userId, idParam(c.req.param('id')));
    const body = await parseBody(c, updatePersonalCategoryRequest);
    const set: Partial<typeof categories.$inferInsert> = {};
    if (body.name !== undefined) set.name = body.name;
    if (body.icon !== undefined) set.icon = body.icon;
    if (body.archived !== undefined) set.archivedAt = body.archived ? (current.archivedAt ?? now()) : null;
    const [row] =
      Object.keys(set).length > 0
        ? await db.update(categories).set(set).where(eq(categories.id, current.id)).returning()
        : [current];
    return c.json<CategoryDto>(await dtoWithCount(row!, userId));
  });

  user.delete('/personal/:id', async (c) => {
    const userId = me(c);
    const current = await ownPersonal(userId, idParam(c.req.param('id')));
    const [used] = await db.select({ n: count() }).from(places).where(eq(places.categoryId, current.id));
    if ((used?.n ?? 0) > 0) throw new ApiException(409, 'category_in_use');
    try {
      await db.delete(categories).where(eq(categories.id, current.id));
    } catch (err) {
      if (dbErrorCode(err) === '23503') throw new ApiException(409, 'category_in_use');
      throw err;
    }
    return c.body(null, 204);
  });

  // ─── Admin: common categories ─────────────────────────────────────────────
  admin.get('/', async (c) => {
    const rows = await db.select().from(categories).where(isNull(categories.ownerId));
    const counts = await placeCounts(rows.map((x) => x.id));
    return c.json<CategoriesResponse>({ categories: sortDtos(rows.map((x) => dtoOf(x, counts.get(x.id) ?? 0))) });
  });

  async function commonRow(id: string): Promise<CategoryRow> {
    const [row] = await db
      .select()
      .from(categories)
      .where(and(eq(categories.id, id), isNull(categories.ownerId)));
    if (!row) throw new ApiException(404, 'not_found');
    return row;
  }

  admin.post('/', async (c) => {
    const body = await parseBody(c, createCommonCategoryRequest);
    if (body.parentId !== null && !(await commonMacro(body.parentId))) {
      throw invalid('parentId', 'categories.errors.parent_invalid');
    }
    const [{ top } = { top: 0 }] = await db
      .select({ top: sql<number>`coalesce(max(${categories.sortOrder}), 0)::int` })
      .from(categories)
      .where(
        and(
          isNull(categories.ownerId),
          body.parentId === null ? isNull(categories.parentId) : eq(categories.parentId, body.parentId),
        ),
      );
    const row = await insertCategory(
      { parentId: body.parentId, name: body.name, nameEn: body.nameEn ?? null, icon: body.icon, sortOrder: top + 1 },
      body.name,
      null,
    );
    await adminLog(c, 'category.created', row.id, { parentId: row.parentId });
    return c.json<CategoryDto>(dtoOf(row, 0), 201);
  });

  // Registered before the /:id routes.
  admin.put('/order', async (c) => {
    const body = await parseBody(c, reorderCategoriesRequest);
    const siblings = await db
      .select({ id: categories.id })
      .from(categories)
      .where(
        and(
          isNull(categories.ownerId),
          body.parentId === null ? isNull(categories.parentId) : eq(categories.parentId, body.parentId),
        ),
      );
    const known = new Set(siblings.map((s) => s.id));
    const exact =
      body.ids.length === known.size &&
      new Set(body.ids).size === body.ids.length &&
      body.ids.every((i) => known.has(i));
    if (!exact) throw invalid('ids', 'categories.errors.order_invalid');
    await db.transaction(async (tx) => {
      for (const [i, id] of body.ids.entries()) {
        await tx.update(categories).set({ sortOrder: i }).where(eq(categories.id, id));
      }
    });
    await adminLog(c, 'category.reordered', body.parentId ?? 'root', {
      parentId: body.parentId,
      count: body.ids.length,
    });
    return c.body(null, 204);
  });

  admin.patch('/:id', async (c) => {
    const current = await commonRow(idParam(c.req.param('id')));
    const body = await parseBody(c, updateCommonCategoryRequest);
    const set: Partial<typeof categories.$inferInsert> = {};
    if (body.name !== undefined) {
      set.name = body.name;
      set.nameKey = null; // renaming a built-in category replaces its translated name
    }
    if (body.nameEn !== undefined) set.nameEn = body.nameEn;
    if (body.icon !== undefined) set.icon = body.icon;
    const archivedChanged = body.archived !== undefined && body.archived !== (current.archivedAt !== null);
    if (archivedChanged) set.archivedAt = body.archived ? now() : null;
    let row = current;
    if (Object.keys(set).length > 0) {
      [row] = (await db.update(categories).set(set).where(eq(categories.id, current.id)).returning()) as [CategoryRow];
    }
    const fields = Object.keys(set).filter((k) => k !== 'archivedAt' && k !== 'nameKey');
    if (fields.length > 0) await adminLog(c, 'category.updated', current.id, { fields });
    if (archivedChanged) await adminLog(c, 'category.archived', current.id, { archived: body.archived === true });
    return c.json<CategoryDto>(await dtoWithCount(row));
  });

  admin.post('/:id/move-places', async (c) => {
    const source = await commonRow(idParam(c.req.param('id')));
    const body = await parseBody(c, movePlacesRequest);
    // A macro-category holds no personal places, but it may hold places of shared lists.
    if (source.parentId === null && (await inLists(source.id)) === 0) {
      throw invalid('id', 'categories.errors.invalid');
    }
    const [target] = await db
      .select()
      .from(categories)
      .where(and(eq(categories.id, body.targetId), isNull(categories.ownerId)));
    if (!target || target.parentId === null || target.archivedAt || target.id === source.id) {
      throw invalid('targetId', 'categories.errors.target_invalid');
    }
    const [macro] = await db
      .select({ archivedAt: categories.archivedAt })
      .from(categories)
      .where(eq(categories.id, target.parentId));
    if (!macro || macro.archivedAt) throw invalid('targetId', 'categories.errors.target_invalid');
    const moved = await db.transaction(async (tx) => {
      const rows = await tx
        .update(places)
        // A maintenance move must not reshuffle the users' "recent" lists.
        .set({ categoryId: target.id, updatedAt: sql`${places.updatedAt}` })
        .where(eq(places.categoryId, source.id))
        .returning({ id: places.id });
      const shared = await tx
        .update(listPlaces)
        .set({ categoryId: target.id })
        .where(eq(listPlaces.categoryId, source.id))
        .returning({ id: listPlaces.id });
      return rows.length + shared.length;
    });
    await adminLog(c, 'category.places_moved', source.id, { from: source.id, to: target.id, count: moved });
    return c.json<{ moved: number }>({ moved });
  });

  admin.delete('/:id', async (c) => {
    const current = await commonRow(idParam(c.req.param('id')));
    const [usedBy] = await db.select({ n: count() }).from(places).where(eq(places.categoryId, current.id));
    const [kids] = await db.select({ n: count() }).from(categories).where(eq(categories.parentId, current.id));
    if ((usedBy?.n ?? 0) > 0 || (kids?.n ?? 0) > 0 || (await inLists(current.id)) > 0)
      throw new ApiException(409, 'category_in_use');
    try {
      await db.delete(categories).where(eq(categories.id, current.id));
    } catch (err) {
      if (dbErrorCode(err) === '23503') throw new ApiException(409, 'category_in_use');
      throw err;
    }
    await adminLog(c, 'category.deleted', current.id, { parentId: current.parentId });
    return c.body(null, 204);
  });

  return { user, admin };
}
