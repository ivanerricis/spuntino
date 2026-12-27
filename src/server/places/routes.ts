import { and, asc, count, desc, eq, gte, inArray, isNotNull, isNull, sql, type SQL } from 'drizzle-orm';
import { Hono } from 'hono';
import type { z } from 'zod';
import {
  FAVORITE_RATING,
  PLACE_NAME_MAX,
  placeCreateInput,
  placeImportCheckInput,
  placeImportInput,
  placeListQuery,
  placeMapQuery,
  placePickQuery,
  placeUpdateInput,
  sameTag,
  similarPlacesQuery,
  type CitiesResponse,
  type PlaceDto,
  type PlaceImportCheckResponse,
  type PlaceImportResponse,
  type PlaceListResponse,
  type PlaceMapResponse,
  type PlacePickResponse,
  type SimilarPlacesResponse,
  type TagsResponse,
  type TopPlacesResponse,
  type TrashResponse,
} from '@shared/places';
import { offlineDetailsQuery, type OfflineDetailsResponse, type OfflineIndexResponse } from '@shared/offline';
import { toCents, toHalves } from '@shared/visits';
import { requireCan } from '../authz/middleware';
import { requireAuth } from '../authz/middleware';
import type { AuthDeps } from '../auth/context';
import { categories, placeVisits, places } from '../db/schema';
import type { AppEnv } from '../http/env';
import { ApiException } from '../http/errors';
import { parseBody, parseQuery } from '../http/validate';
import { haversineMeters } from '../maps/routes';
import { removePlaceFiles } from '../media/storage';
import { normalizeForSearch, placeSearchText } from '@shared/text';
import { coversOf, idParam, purgeAtOf, summaryOf, type PlaceRow } from './dto';
import { APP_VERSION } from '../version';
import { placeDetail, placeDetailsForCopy, recomputePlace } from './visits';

type Scope = 'active' | 'trashed';

const INVALID_CATEGORY = () =>
  new ApiException(400, 'validation', { fields: { categoryId: 'places.errors.category_invalid' } });

/** NFKD can make a name longer than the column ("…" becomes "..."). */
const normalizedName = (name: string) => [...normalizeForSearch(name)].slice(0, PLACE_NAME_MAX).join('');

/** Two places with the same name this close are the same one, for the import. */
const SAME_PLACE_METERS = 300;

/**
 * Changes whenever the detail of a place does. With the category, because moving places to another one leaves
 * updated_at alone; with the app version, because a new one may add fields.
 */
const copyVersion = (p: Pick<PlaceRow, 'updatedAt' | 'categoryId'>) =>
  `${p.updatedAt.getTime()}.${p.categoryId}.${APP_VERSION}`;

/** Escapes LIKE wildcards so user input is always matched literally. */
export const escapeLike = (value: string) => value.replace(/[\\%_]/g, '\\$&');

/**
 * Order by distance (haversine, without the constant factors: only the order matters). Also right across the
 * antimeridian. Places without a position come last.
 */
const distanceFrom = (lat: number, lng: number) => sql`
  power(sin(radians(${places.lat} - ${lat}::double precision) / 2), 2)
  + cos(radians(${lat}::double precision)) * cos(radians(${places.lat}))
  * power(sin(radians(${places.lng} - ${lng}::double precision) / 2), 2) asc nulls last`;

export function createPlaceRoutes(deps: AuthDeps) {
  const { db, now, config, logger } = deps;
  const r = new Hono<AppEnv>();
  r.use('*', requireAuth);

  const me = (c: { get(k: 'auth'): AppEnv['Variables']['auth'] }) => c.get('auth')!.user.id;

  async function findPlace(userId: string, id: string, scope: Scope | 'any'): Promise<PlaceRow> {
    const conds = [eq(places.id, id), eq(places.userId, userId)];
    if (scope === 'active') conds.push(isNull(places.deletedAt));
    if (scope === 'trashed') conds.push(isNotNull(places.deletedAt));
    const [row] = await db
      .select()
      .from(places)
      .where(and(...conds));
    if (!row) throw new ApiException(404, 'not_found');
    return row;
  }

  /**
   * A place uses a subcategory that is common or the caller's own, and neither it nor its macro is archived.
   * Keeping the place's current category is always allowed, even if archived since.
   */
  async function assertCategory(userId: string, categoryId: string, currentCategoryId?: string): Promise<void> {
    const [sub] = await db.select().from(categories).where(eq(categories.id, categoryId));
    if (!sub || sub.parentId === null || (sub.ownerId !== null && sub.ownerId !== userId)) throw INVALID_CATEGORY();
    if (categoryId === currentCategoryId) return;
    if (sub.archivedAt) throw INVALID_CATEGORY();
    const [parent] = await db.select().from(categories).where(eq(categories.id, sub.parentId));
    if (!parent || parent.archivedAt) throw INVALID_CATEGORY();
  }

  /** The place's own fields; rating, status, visit count and search text are derived by recomputePlace. */
  const fieldsOf = (body: ReturnType<typeof placeUpdateInput.parse>) => ({
    name: body.name,
    nameNormalized: normalizedName(body.name),
    categoryId: body.categoryId,
    notes: body.notes,
    address: body.address,
    city: body.city,
    mapUrl: body.mapUrl,
    // Left out, the ones the place has stay.
    ...(body.phone === undefined ? {} : { phone: body.phone }),
    ...(body.website === undefined ? {} : { website: body.website }),
    lat: body.coords?.lat ?? null,
    lng: body.coords?.lng ?? null,
  });

  /** Tags written with other capitals than on the user's other places take the spelling already there. */
  async function knownTags(userId: string, tags: string[] | undefined): Promise<{ tags?: string[] }> {
    if (!tags?.length) return tags ? { tags } : {};
    const own = await tagsOf(userId);
    return { tags: tags.map((tag) => own.find((x) => sameTag(x, tag)) ?? tag) };
  }

  /** One spelling for each tag of the user's places (the trash is left out). */
  async function tagsOf(userId: string): Promise<string[]> {
    const tag = sql<string>`unnest(${places.tags})`.as('tag');
    const used = db
      .select({ tag })
      .from(places)
      .where(and(eq(places.userId, userId), isNull(places.deletedAt)))
      .as('used');
    const rows = await db
      .select({ tag: sql<string>`min(${used.tag})` })
      .from(used)
      .groupBy(sql`lower(${used.tag})`)
      .orderBy(sql`lower(${used.tag})`);
    return rows.map((x) => x.tag);
  }

  const detail = (row: PlaceRow): Promise<PlaceDto> => placeDetail(db, row);

  /** Most visited first; used by the "visits" sort and the top places. */
  const mostVisited = [
    desc(places.visitCount),
    sql`${places.rating} desc nulls last`,
    sql`${places.visitedOn} desc nulls last`,
    asc(places.id),
  ];

  /** The filters shared by the list and the map: the caller's own places, never the trash. */
  function filtersOf(userId: string, q: z.output<typeof placeMapQuery>): SQL | undefined {
    const conds: SQL[] = [eq(places.userId, userId), isNull(places.deletedAt)];
    if (q.status) conds.push(eq(places.status, q.status));
    if (q.minRating) conds.push(sql`${places.rating} >= ${toHalves(q.minRating)}`);
    if (q.city) conds.push(sql`lower(${places.city}) = ${q.city.toLowerCase()}`);
    if (q.tags?.length) {
      // Whatever the capitals: a place taken out of the trash may have others.
      for (const tag of q.tags) {
        conds.push(sql`EXISTS (SELECT 1 FROM unnest(${places.tags}) AS own WHERE lower(own) = ${tag.toLowerCase()})`);
      }
    }
    if (q.q) {
      const needle = normalizeForSearch(q.q);
      if (needle) conds.push(sql`${places.searchText} ILIKE ${`%${escapeLike(needle)}%`} ESCAPE '\\'`);
    }
    if (q.categoryId) {
      // A macro-category matches every subcategory under it (common, and the caller's personal ones).
      conds.push(sql`${places.categoryId} IN (
        SELECT c.id FROM ${categories} c
        WHERE (c.id = ${q.categoryId} OR c.parent_id = ${q.categoryId})
          AND (c.owner_id IS NULL OR c.owner_id = ${userId}))`);
    }
    return and(...conds);
  }

  // ─── List ─────────────────────────────────────────────────────────────────
  r.get('/', async (c) => {
    const userId = me(c);
    const q = parseQuery(c, placeListQuery);
    const where = filtersOf(userId, q);
    const order = {
      recent: [desc(places.updatedAt), asc(places.id)],
      name: [asc(places.nameNormalized), asc(places.id)],
      rating: [sql`${places.rating} desc nulls last`, asc(places.nameNormalized), asc(places.id)],
      visited: [sql`${places.visitedOn} desc nulls last`, desc(places.updatedAt), asc(places.id)],
      visits: mostVisited,
      distance: [distanceFrom(q.lat ?? 0, q.lng ?? 0), asc(places.nameNormalized), asc(places.id)],
    }[q.sort];

    // Independent queries in parallel: one round trip to the database instead of three.
    const [rows, [{ total } = { total: 0 }], grouped] = await Promise.all([
      db
        .select()
        .from(places)
        .where(where)
        .orderBy(...order)
        .limit(q.limit)
        .offset(q.offset),
      db.select({ total: count() }).from(places).where(where),
      db
        .select({ status: places.status, n: count() })
        .from(places)
        .where(and(eq(places.userId, userId), isNull(places.deletedAt)))
        .groupBy(places.status),
    ]);
    const counts = { toVisit: 0, visited: 0 };
    for (const g of grouped) counts[g.status === 'visited' ? 'visited' : 'toVisit'] = g.n;
    const covers = await coversOf(
      db,
      rows.map((p) => p.id),
    );
    return c.json<PlaceListResponse>({
      items: rows.map((p) => summaryOf(p, covers.get(p.id) ?? null)),
      total,
      counts,
    });
  });

  /** Every place with a position that matches the filters, for the map; registered before /:id. */
  r.get('/map', async (c) => {
    const where = filtersOf(me(c), parseQuery(c, placeMapQuery));
    const [rows, [{ n } = { n: 0 }]] = await Promise.all([
      db
        .select()
        .from(places)
        .where(and(where, isNotNull(places.lat), isNotNull(places.lng)))
        .orderBy(asc(places.nameNormalized), asc(places.id)),
      db
        .select({ n: count() })
        .from(places)
        .where(and(where, isNull(places.lat))),
    ]);
    const covers = await coversOf(
      db,
      rows.map((p) => p.id),
    );
    return c.json<PlaceMapResponse>({
      items: rows.map((p) => ({
        ...summaryOf(p, covers.get(p.id) ?? null),
        coords: { lat: p.lat!, lng: p.lng! },
      })),
      withoutPosition: n,
    });
  });

  /** "Dove mangio stasera?": one place at random, still to visit or among the best rated; registered before /:id. */
  r.get('/pick', async (c) => {
    const { from, exclude, ...filters } = parseQuery(c, placePickQuery);
    const where = filtersOf(me(c), {
      ...filters,
      ...(from === 'to_visit' ? { status: 'to_visit' } : { minRating: FAVORITE_RATING }),
    });
    const [[row], [{ total } = { total: 0 }]] = await Promise.all([
      db
        .select()
        .from(places)
        .where(where)
        // The one on screen last: it comes back only when there is no other.
        .orderBy(...(exclude ? [sql`${places.id} = ${exclude}`] : []), sql`random()`)
        .limit(1),
      db.select({ total: count() }).from(places).where(where),
    ]);
    if (!row) return c.json<PlacePickResponse>({ place: null, total: 0 });
    const covers = await coversOf(db, [row.id]);
    return c.json<PlacePickResponse>({
      place: {
        ...summaryOf(row, covers.get(row.id) ?? null),
        address: row.address,
        coords: row.lat !== null && row.lng !== null ? { lat: row.lat, lng: row.lng } : null,
      },
      total,
    });
  });

  r.get('/cities', async (c) => {
    const rows = await db
      .select({ city: sql<string>`min(${places.city})` })
      .from(places)
      .where(and(eq(places.userId, me(c)), isNull(places.deletedAt), isNotNull(places.city)))
      .groupBy(sql`lower(${places.city})`)
      .orderBy(sql`lower(${places.city})`);
    return c.json<CitiesResponse>({ cities: rows.map((x) => x.city) });
  });

  r.get('/tags', async (c) => c.json<TagsResponse>({ tags: await tagsOf(me(c)) }));

  /** Up to 3 places visited at least twice; registered before /:id. */
  r.get('/top', async (c) => {
    const rows = await db
      .select()
      .from(places)
      .where(and(eq(places.userId, me(c)), isNull(places.deletedAt), gte(places.visitCount, 2)))
      .orderBy(...mostVisited)
      .limit(3);
    const covers = await coversOf(
      db,
      rows.map((p) => p.id),
    );
    return c.json<TopPlacesResponse>({ items: rows.map((p) => summaryOf(p, covers.get(p.id) ?? null)) });
  });

  r.get('/similar', async (c) => {
    const userId = me(c);
    const q = parseQuery(c, similarPlacesQuery);
    const needle = normalizeForSearch(q.name);
    const conds: SQL[] = [
      eq(places.userId, userId),
      isNull(places.deletedAt),
      sql`(${places.nameNormalized} LIKE ${`%${escapeLike(needle)}%`} ESCAPE '\\' OR similarity(${places.nameNormalized}, ${needle}) >= 0.5)`,
    ];
    if (q.city) conds.push(sql`(${places.city} IS NULL OR lower(${places.city}) = ${q.city.toLowerCase()})`);
    if (q.excludeId) conds.push(sql`${places.id} <> ${q.excludeId}`);
    const rows = await db
      .select()
      .from(places)
      .where(and(...conds))
      .orderBy(sql`similarity(${places.nameNormalized}, ${needle}) desc`, asc(places.id))
      .limit(5);
    return c.json<SimilarPlacesResponse>({
      items: rows.map((p) => ({ id: p.id, name: p.name, city: p.city, status: p.status, categoryId: p.categoryId })),
    });
  });

  // ─── Copy on the device, to read without a connection (registered before /:id) ───
  r.get('/offline', async (c) => {
    const userId = me(c);
    const rows = await db
      .select({ id: places.id, updatedAt: places.updatedAt, categoryId: places.categoryId })
      .from(places)
      .where(and(eq(places.userId, userId), isNull(places.deletedAt)));
    return c.json<OfflineIndexResponse>({ userId, items: rows.map((p) => ({ id: p.id, version: copyVersion(p) })) });
  });

  r.get('/offline/details', async (c) => {
    const { ids } = parseQuery(c, offlineDetailsQuery);
    const rows = await db
      .select()
      .from(places)
      .where(and(eq(places.userId, me(c)), isNull(places.deletedAt), inArray(places.id, ids)));
    const details = await placeDetailsForCopy(db, rows);
    return c.json<OfflineDetailsResponse>({
      items: details.map((place, i) => ({ version: copyVersion(rows[i]!), place })),
    });
  });

  // ─── Trash (registered before /:id) ───────────────────────────────────────
  r.get('/trash', async (c) => {
    const rows = await db
      .select()
      .from(places)
      .where(and(eq(places.userId, me(c)), isNotNull(places.deletedAt)))
      .orderBy(desc(places.deletedAt), asc(places.id));
    const covers = await coversOf(
      db,
      rows.map((p) => p.id),
    );
    return c.json<TrashResponse>({
      items: rows.map((p) => ({
        ...summaryOf(p, covers.get(p.id) ?? null),
        deletedAt: p.deletedAt!.toISOString(),
        purgeAt: purgeAtOf(p.deletedAt!),
      })),
    });
  });

  r.delete('/trash', async (c) => {
    const removed = await db
      .delete(places)
      .where(and(eq(places.userId, me(c)), isNotNull(places.deletedAt)))
      .returning({ id: places.id });
    await Promise.all(removed.map((p) => removePlaceFiles(logger, config.uploadsDir, p.id)));
    return c.body(null, 204);
  });

  // ─── CRUD ─────────────────────────────────────────────────────────────────
  r.post('/', requireCan('place.create', now), async (c) => {
    const userId = me(c);
    const body = await parseBody(c, placeCreateInput);
    await assertCategory(userId, body.categoryId);
    const tags = await knownTags(userId, body.tags);
    const t = now();
    const row = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(places)
        .values({ ...fieldsOf(body), ...tags, userId, createdAt: t, updatedAt: t })
        .returning();
      if (body.status === 'visited') {
        const v = body.firstVisit;
        await tx.insert(placeVisits).values({
          placeId: created!.id,
          visitedOn: v.visitedOn,
          rating: toHalves(v.rating),
          review: v.review,
          spentCents: v.spent === null ? null : toCents(v.spent),
          currency: v.currency,
          createdAt: t,
          updatedAt: t,
        });
      }
      return recomputePlace(tx, created!.id, t);
    });
    return c.json<PlaceDto>(await detail(row), 201);
  });

  /** Same name, and not known to be somewhere else: a chain has more than one place with its name. */
  r.post('/import/check', async (c) => {
    const { items } = await parseBody(c, placeImportCheckInput);
    const wanted = items.map((item) => ({ ...item, key: normalizedName(item.name) }));
    const rows = await db
      .select({ key: places.nameNormalized, lat: places.lat, lng: places.lng })
      .from(places)
      .where(
        and(
          eq(places.userId, me(c)),
          isNull(places.deletedAt),
          inArray(places.nameNormalized, [...new Set(wanted.map((w) => w.key))]),
        ),
      );
    return c.json<PlaceImportCheckResponse>({
      existing: wanted.map(({ key, coords }) =>
        rows.some(
          (row) =>
            row.key === key &&
            (!coords ||
              row.lat === null ||
              row.lng === null ||
              haversineMeters(coords, { lat: row.lat, lng: row.lng }) <= SAME_PLACE_METERS),
        ),
      ),
    });
  });

  r.post('/import', requireCan('place.create', now), async (c) => {
    const userId = me(c);
    const { items } = await parseBody(c, placeImportInput);
    for (const categoryId of new Set(items.map((item) => item.categoryId))) await assertCategory(userId, categoryId);
    const t = now();
    const created = await db
      .insert(places)
      .values(
        items.map((item) => ({
          ...fieldsOf(item),
          searchText: placeSearchText({ name: item.name, city: item.city, notes: item.notes, reviews: [] }),
          userId,
          createdAt: t,
          updatedAt: t,
        })),
      )
      .returning({ id: places.id, name: places.name, lat: places.lat });
    return c.json<PlaceImportResponse>(
      { items: created.map(({ id, name, lat }) => ({ id, name, hasCoords: lat !== null })) },
      201,
    );
  });

  r.get('/:id', async (c) => {
    const row = await findPlace(me(c), idParam(c.req.param('id')), 'any');
    return c.json<PlaceDto>(await detail(row));
  });

  r.put('/:id', async (c) => {
    const userId = me(c);
    const current = await findPlace(userId, idParam(c.req.param('id')), 'active');
    // Own fields only: visits are changed through their routes.
    const body = await parseBody(c, placeUpdateInput);
    await assertCategory(userId, body.categoryId, current.categoryId);
    const tags = await knownTags(userId, body.tags);
    const row = await db.transaction(async (tx) => {
      await tx.select({ id: places.id }).from(places).where(eq(places.id, current.id)).for('update');
      await tx
        .update(places)
        .set({ ...fieldsOf(body), ...tags })
        .where(and(eq(places.id, current.id), eq(places.userId, userId)));
      return recomputePlace(tx, current.id, now());
    });
    return c.json<PlaceDto>(await detail(row));
  });

  r.delete('/:id', async (c) => {
    const userId = me(c);
    const current = await findPlace(userId, idParam(c.req.param('id')), 'active');
    await db
      .update(places)
      .set({ deletedAt: now() })
      .where(and(eq(places.id, current.id), eq(places.userId, userId)));
    return c.body(null, 204);
  });

  r.post('/:id/restore', async (c) => {
    const userId = me(c);
    const current = await findPlace(userId, idParam(c.req.param('id')), 'trashed');
    const [row] = await db
      .update(places)
      .set({ deletedAt: null, updatedAt: now() })
      .where(and(eq(places.id, current.id), eq(places.userId, userId)))
      .returning();
    return c.json<PlaceDto>(await detail(row!));
  });

  r.delete('/:id/permanent', async (c) => {
    const userId = me(c);
    const current = await findPlace(userId, idParam(c.req.param('id')), 'trashed');
    await db.delete(places).where(and(eq(places.id, current.id), eq(places.userId, userId)));
    await removePlaceFiles(logger, config.uploadsDir, current.id);
    return c.body(null, 204);
  });

  return r;
}
