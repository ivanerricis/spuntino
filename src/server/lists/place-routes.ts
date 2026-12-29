import { and, count, eq, gt, inArray, isNotNull, isNull, ne } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import {
  LIST_PLACES_MAX,
  listAddOwnInput,
  listLinkPlaceInput,
  listPlaceInput,
  listPlacesQuery,
  listSaveInput,
  listVisitInput,
  type ListAddOwnResponse,
  type ListOpinion,
  type ListOwnPlacesResponse,
  type ListPlaceDetail,
  type ListPlaceDto,
  type ListPlacesResponse,
  type ListSaveResponse,
  type ListVisitResponse,
} from '@shared/lists';
import { normalizeForSearch, placeSearchText } from '@shared/text';
import { fromHalves } from '@shared/visits';
import type { AuthDeps } from '../auth/context';
import type { Database } from '../db/client';
import { categories, listPlaceLinks, listPlaces, places, users } from '../db/schema';
import type { AppEnv } from '../http/env';
import { ApiException } from '../http/errors';
import { parseBody, parseQuery } from '../http/validate';
import { assertCategory, INVALID_CATEGORY, insertPlace, normalizedName } from '../places/create';
import { idParam } from '../places/dto';
import { lockedMembership, type Membership } from './access';
import { removedCutoff } from './cleanup';
import { me, memberOf } from './context';
import { isNewFor, livePlaces, membersOf, personColumns, personOf, placeBaseOf, type ListPlaceRow } from './dto';
import { visibleLinks, visibleVisits, type VisibleLink } from './opinions';

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];
type Reader = Pick<Database, 'select'>;

/** Two places with the same name in the same city are the same row of a list. */
const sameKey = (p: { nameNormalized: string; city: string | null }) =>
  JSON.stringify([p.nameNormalized, normalizeForSearch(p.city ?? '')]);

/** A common category, macro or sub, not archived (nor its macro). The current one may stay. */
async function assertListCategory(db: Reader, categoryId: string, currentCategoryId?: string): Promise<void> {
  const [cat] = await db.select().from(categories).where(eq(categories.id, categoryId));
  if (!cat || cat.ownerId !== null) throw INVALID_CATEGORY();
  if (categoryId === currentCategoryId) return;
  if (cat.archivedAt) throw INVALID_CATEGORY();
  if (cat.parentId === null) return;
  const [macro] = await db.select().from(categories).where(eq(categories.id, cat.parentId));
  if (!macro || macro.archivedAt) throw INVALID_CATEGORY();
}

const fieldsOf = (body: ReturnType<typeof listPlaceInput.parse>) => ({
  name: body.name,
  nameNormalized: normalizedName(body.name),
  categoryId: body.categoryId,
  address: body.address,
  city: body.city,
  mapUrl: body.mapUrl,
  // Left out, the ones the row has stay.
  ...(body.phone === undefined ? {} : { phone: body.phone }),
  ...(body.website === undefined ? {} : { website: body.website }),
  lat: body.coords?.lat ?? null,
  lng: body.coords?.lng ?? null,
});

async function assertRoom(tx: Tx, listId: string, adding = 1): Promise<void> {
  const [rows] = await tx
    .select({ n: count() })
    .from(listPlaces)
    .where(and(eq(listPlaces.listId, listId), isNull(listPlaces.removedAt)));
  if (rows!.n + adding > LIST_PLACES_MAX) throw new ApiException(409, 'list_places_limit');
}

/**
 * Makes `placeId` the caller's place for a row. A personal place is one row of a list at most, and one row has one
 * place of each person: an older link of either (a removed row, a place in the trash) gives way.
 */
async function setLink(tx: Tx, link: typeof listPlaceLinks.$inferInsert): Promise<void> {
  await tx
    .delete(listPlaceLinks)
    .where(
      and(
        eq(listPlaceLinks.listId, link.listId),
        eq(listPlaceLinks.placeId, link.placeId),
        ne(listPlaceLinks.listPlaceId, link.listPlaceId),
      ),
    );
  await tx
    .insert(listPlaceLinks)
    .values(link)
    .onConflictDoUpdate({
      target: [listPlaceLinks.listPlaceId, listPlaceLinks.userId],
      set: { placeId: link.placeId },
    });
}

/** The caller's links of a list, with their places still out of the trash. */
function ownLinks(db: Reader, userId: string, listId: string) {
  return db
    .select({ listPlaceId: listPlaceLinks.listPlaceId, placeId: listPlaceLinks.placeId })
    .from(listPlaceLinks)
    .innerJoin(places, eq(places.id, listPlaceLinks.placeId))
    .where(and(eq(listPlaceLinks.listId, listId), eq(listPlaceLinks.userId, userId), isNull(places.deletedAt)));
}

async function liveRow(db: Reader, listId: string, rowId: string): Promise<ListPlaceRow> {
  const [row] = await db
    .select()
    .from(listPlaces)
    .where(and(eq(listPlaces.id, rowId), eq(listPlaces.listId, listId), isNull(listPlaces.removedAt)));
  if (!row) throw new ApiException(404, 'not_found');
  return row;
}

/** Who added each row: members keep their photo, those who left show as initials. */
async function authorsOf(db: Reader, m: Membership, rows: ListPlaceRow[]) {
  const members = new Map((await membersOf(db, [m.list])).get(m.list.id)!.map((p) => [p.userId, p]));
  const gone = [...new Set(rows.map((p) => p.addedBy).filter((id) => id !== null && !members.has(id)))] as string[];
  const others = gone.length ? await db.select(personColumns).from(users).where(inArray(users.id, gone)) : [];
  const out = new Map(others.map((u) => [u.id, personOf(u, null)]));
  for (const { isOwner: _, ...person } of members.values()) out.set(person.userId, person);
  return { out, members };
}

export function createListPlaceRoutes({ db, now }: AuthDeps) {
  const r = new Hono<AppEnv>();

  const summaryOfRows = (userId: string, m: Membership, links: VisibleLink[]) => {
    const byRow = Map.groupBy(links, (l) => l.listPlaceId);
    return (row: ListPlaceRow) => {
      const own = byRow.get(row.id) ?? [];
      const opinions = own
        .filter((l) => l.visitCount > 0)
        .map((l) => ({ userId: l.userId, rating: fromHalves(l.rating!), visitCount: l.visitCount }));
      return {
        opinions,
        links: own,
        flags: {
          isNew: isNewFor(row, userId, m.member.lastSeenAt),
          tried: opinions.length > 0,
          myPlaceId: own.find((l) => l.userId === userId)?.placeId ?? null,
        },
      };
    };
  };

  async function detailOf(userId: string, m: Membership, row: ListPlaceRow): Promise<ListPlaceDetail> {
    const links = await visibleLinks(db, userId, eq(listPlaceLinks.listPlaceId, row.id));
    const [{ visits, photos }, { out: authors, members }] = await Promise.all([
      visibleVisits(db, links),
      authorsOf(db, m, [row]),
    ]);
    const { flags } = summaryOfRows(userId, m, links)(row);
    const photosBy = Map.groupBy(photos, (p) => p.visitId);
    const opinions: ListOpinion[] = links
      // Somebody who left between the two reads is not in `members` any more.
      .filter((l) => l.visitCount > 0 && members.has(l.userId))
      .sort((a, b) => Number(b.userId === userId) - Number(a.userId === userId))
      .map((l) => {
        const { isOwner: _, ...person } = members.get(l.userId)!;
        return {
          person,
          rating: fromHalves(l.rating!),
          visits: visits
            .filter((v) => v.placeId === l.placeId)
            .map((v) => ({
              id: v.id,
              visitedOn: v.visitedOn,
              rating: fromHalves(v.rating),
              review: v.review,
              photos: (photosBy.get(v.id) ?? []).map((p) => ({
                id: p.id,
                width: p.width,
                height: p.height,
                url: `/api/lists/${m.list.id}/photos/${p.id}`,
                thumbUrl: `/api/lists/${m.list.id}/photos/${p.id}?size=thumb`,
              })),
            })),
        };
      });
    let suggestion: ListPlaceDetail['suggestion'] = null;
    if (!flags.myPlaceId) {
      const linked = new Set((await ownLinks(db, userId, m.list.id)).map((l) => l.placeId));
      const same = await db
        .select({ id: places.id, name: places.name, city: places.city, nameNormalized: places.nameNormalized })
        .from(places)
        .where(and(eq(places.userId, userId), isNull(places.deletedAt), eq(places.nameNormalized, row.nameNormalized)))
        .orderBy(places.createdAt, places.id);
      const found = same.find((p) => !linked.has(p.id) && sameKey(p) === sameKey(row));
      if (found) suggestion = { placeId: found.id, name: found.name, city: found.city };
    }
    return {
      ...placeBaseOf(row, { addedBy: row.addedBy ? (authors.get(row.addedBy) ?? null) : null, ...flags }),
      opinions,
      suggestion,
    };
  }

  /** Membership first, then the row: an outsider never learns whether either exists. */
  async function rowOf(c: Context<AppEnv>) {
    const m = await memberOf(db, c);
    const row = await liveRow(db, m.list.id, idParam(c.req.param('placeId')));
    return { m, row, userId: me(c) };
  }

  /** Runs with the list locked, the membership and the row read again. */
  const locked = <T>(userId: string, listId: string, rowId: string, work: (tx: Tx, row: ListPlaceRow) => Promise<T>) =>
    db.transaction(async (tx) => {
      await lockedMembership(tx, userId, listId);
      return work(tx, await liveRow(tx, listId, rowId));
    });

  const detail = async (userId: string, m: Membership, rowId: string) =>
    detailOf(userId, m, await liveRow(db, m.list.id, rowId));

  r.get('/:id/places', async (c) => {
    const userId = me(c);
    const m = await memberOf(db, c);
    const q = parseQuery(c, listPlacesQuery);
    const [rows, links] = await Promise.all([
      livePlaces(db, m.list.id),
      visibleLinks(db, userId, eq(listPlaceLinks.listId, m.list.id)),
    ]);
    const { out: authors } = await authorsOf(db, m, rows);
    const summary = summaryOfRows(userId, m, links);
    const all: ListPlaceDto[] = rows.map((row) => {
      const { opinions, flags } = summary(row);
      return {
        ...placeBaseOf(row, { addedBy: row.addedBy ? (authors.get(row.addedBy) ?? null) : null, ...flags }),
        opinions,
      };
    });
    const tried = all.filter((p) => p.tried).length;
    const needle = normalizeForSearch(q.q ?? '');
    return c.json<ListPlacesResponse>({
      items: all.filter(
        (p) =>
          (!q.status || p.tried === (q.status === 'tried')) &&
          (!needle || normalizeForSearch(`${p.name} ${p.city ?? ''}`).includes(needle)),
      ),
      counts: { tried, toTry: all.length - tried },
    });
  });

  /** For the picker: which of the caller's places are in already, and which would only be linked. */
  r.get('/:id/own-places', async (c) => {
    const userId = me(c);
    const { list } = await memberOf(db, c);
    const [own, rows, links] = await Promise.all([
      db
        .select({ id: places.id, nameNormalized: places.nameNormalized, city: places.city })
        .from(places)
        .where(and(eq(places.userId, userId), isNull(places.deletedAt))),
      livePlaces(db, list.id),
      ownLinks(db, userId, list.id),
    ]);
    const live = new Set(rows.map((p) => p.id));
    const mine = links.filter((l) => live.has(l.listPlaceId));
    const linkedPlaces = new Set(mine.map((l) => l.placeId));
    const linkedRows = new Set(mine.map((l) => l.listPlaceId));
    const byKey = Map.groupBy(rows, sameKey);
    const answer: ListOwnPlacesResponse = { inList: [], matching: [] };
    for (const p of own) {
      const same = byKey.get(sameKey(p));
      if (linkedPlaces.has(p.id)) answer.inList.push(p.id);
      else if (same) (same.some((row) => !linkedRows.has(row.id)) ? answer.matching : answer.inList).push(p.id);
    }
    return c.json<ListOwnPlacesResponse>(answer);
  });

  r.post('/:id/places/from-own', async (c) => {
    const userId = me(c);
    const { list } = await memberOf(db, c);
    const { placeIds } = await parseBody(c, listAddOwnInput);
    const result = await db.transaction(async (tx) => {
      await lockedMembership(tx, userId, list.id);
      const found = await tx
        .select({ place: places, ownerId: categories.ownerId, macroId: categories.parentId })
        .from(places)
        .innerJoin(categories, eq(categories.id, places.categoryId))
        .where(and(inArray(places.id, placeIds), eq(places.userId, userId), isNull(places.deletedAt)));
      const byId = new Map(found.map((x) => [x.place.id.toLowerCase(), x]));
      const rows = await livePlaces(tx, list.id);
      const live = new Set(rows.map((p) => p.id));
      const mine = (await ownLinks(tx, userId, list.id)).filter((l) => live.has(l.listPlaceId));
      const linkedPlaces = new Set(mine.map((l) => l.placeId));
      const linkedRows = new Set(mine.map((l) => l.listPlaceId));
      // Oldest row first: the one a second place with the same name joins.
      const byKey = Map.groupBy(
        rows.toReversed().map((p) => ({ id: p.id, key: sameKey(p) })),
        (p) => p.key,
      );
      const done: ListAddOwnResponse = { added: 0, linked: 0, alreadyThere: 0 };
      let total = rows.length;
      const t = now();
      // In the order sent; what is not the caller's, or in the trash, is passed over.
      for (const id of new Set(placeIds.map((x) => x.toLowerCase()))) {
        const item = byId.get(id);
        if (!item) continue;
        const { place, ownerId, macroId } = item;
        const key = sameKey(place);
        const same = byKey.get(key) ?? [];
        const target = same.find((row) => !linkedRows.has(row.id));
        if (linkedPlaces.has(place.id) || (same.length > 0 && !target)) {
          done.alreadyThere++;
          continue;
        }
        let rowId = target?.id;
        if (rowId) done.linked++;
        else {
          if (total >= LIST_PLACES_MAX) throw new ApiException(409, 'list_places_limit');
          const [row] = await tx
            .insert(listPlaces)
            .values({
              listId: list.id,
              // A personal category is nobody else's business: the row takes its common macro.
              categoryId: ownerId === null ? place.categoryId : macroId!,
              name: place.name,
              nameNormalized: place.nameNormalized,
              address: place.address,
              city: place.city,
              mapUrl: place.mapUrl,
              phone: place.phone,
              website: place.website,
              lat: place.lat,
              lng: place.lng,
              addedBy: userId,
              createdAt: t,
              updatedAt: t,
            })
            .returning({ id: listPlaces.id });
          rowId = row!.id;
          byKey.set(key, [{ id: rowId, key }]);
          total++;
          done.added++;
        }
        await setLink(tx, { listPlaceId: rowId, listId: list.id, userId, placeId: place.id });
        linkedPlaces.add(place.id);
        linkedRows.add(rowId);
      }
      return done;
    });
    return c.json<ListAddOwnResponse>(result);
  });

  r.post('/:id/places', async (c) => {
    const userId = me(c);
    const m = await memberOf(db, c);
    const body = await parseBody(c, listPlaceInput);
    await assertListCategory(db, body.categoryId);
    const id = await db.transaction(async (tx) => {
      await lockedMembership(tx, userId, m.list.id);
      await assertRoom(tx, m.list.id);
      const t = now();
      const [row] = await tx
        .insert(listPlaces)
        .values({ ...fieldsOf(body), listId: m.list.id, addedBy: userId, createdAt: t, updatedAt: t })
        .returning({ id: listPlaces.id });
      return row!.id;
    });
    return c.json<ListPlaceDetail>(await detail(userId, m, id), 201);
  });

  r.get('/:id/places/:placeId', async (c) => {
    const { userId, m, row } = await rowOf(c);
    return c.json<ListPlaceDetail>(await detailOf(userId, m, row));
  });

  r.put('/:id/places/:placeId', async (c) => {
    const { userId, m, row } = await rowOf(c);
    const body = await parseBody(c, listPlaceInput);
    await locked(userId, m.list.id, row.id, async (tx, current) => {
      await assertListCategory(tx, body.categoryId, current.categoryId);
      await tx
        .update(listPlaces)
        .set({ ...fieldsOf(body), updatedAt: now() })
        .where(eq(listPlaces.id, row.id));
    });
    return c.json<ListPlaceDetail>(await detail(userId, m, row.id));
  });

  /** Only marked: "undo" (restore) gives it back with everybody's links. */
  r.delete('/:id/places/:placeId', async (c) => {
    const { userId, m, row } = await rowOf(c);
    await locked(userId, m.list.id, row.id, async (tx) => {
      await tx.update(listPlaces).set({ removedAt: now() }).where(eq(listPlaces.id, row.id));
    });
    return c.body(null, 204);
  });

  r.post('/:id/places/:placeId/restore', async (c) => {
    const userId = me(c);
    const m = await memberOf(db, c);
    const rowId = idParam(c.req.param('placeId'));
    await db.transaction(async (tx) => {
      await lockedMembership(tx, userId, m.list.id);
      const here = and(eq(listPlaces.id, rowId), eq(listPlaces.listId, m.list.id));
      const [gone] = await tx
        .select({ id: listPlaces.id })
        .from(listPlaces)
        .where(and(here, isNotNull(listPlaces.removedAt), gt(listPlaces.removedAt, removedCutoff(now()))));
      // Undone twice: the second finds it already back.
      if (!gone) return void (await liveRow(tx, m.list.id, rowId));
      await assertRoom(tx, m.list.id);
      await tx.update(listPlaces).set({ removedAt: null }).where(here);
    });
    return c.json<ListPlaceDetail>(await detail(userId, m, rowId));
  });

  /** The caller's own place made from a row: its common data, under a subcategory of theirs or a common one. */
  async function saveAsOwn(
    tx: Tx,
    userId: string,
    row: ListPlaceRow,
    categoryId: string | undefined,
    visit: Parameters<typeof insertPlace>[2],
  ) {
    const chosen = categoryId ?? row.categoryId;
    await assertCategory(tx, userId, chosen).catch((err: unknown) => {
      // Nothing was chosen and the row's own cannot be used (a macro, or archived): ask for one.
      if (categoryId) throw err;
      throw new ApiException(400, 'validation', { fields: { categoryId: 'places.errors.category_required' } });
    });
    const saved = await insertPlace(
      tx,
      {
        userId,
        categoryId: chosen,
        name: row.name,
        nameNormalized: row.nameNormalized,
        searchText: placeSearchText({ name: row.name, city: row.city, notes: null, reviews: [] }),
        address: row.address,
        city: row.city,
        mapUrl: row.mapUrl,
        phone: row.phone,
        website: row.website,
        lat: row.lat,
        lng: row.lng,
      },
      visit,
      now(),
    );
    await setLink(tx, { listPlaceId: row.id, listId: row.listId, userId, placeId: saved.row.id });
    return saved;
  }

  const myPlaceFor = async (tx: Tx, userId: string, row: ListPlaceRow) =>
    (await ownLinks(tx, userId, row.listId)).find((l) => l.listPlaceId === row.id)?.placeId;

  /** "Salva tra i tuoi". Asked twice, the second answers with the place already made. */
  r.post('/:id/places/:placeId/save', async (c) => {
    const { userId, m, row } = await rowOf(c);
    const { categoryId } = await parseBody(c, listSaveInput);
    const { placeId, created } = await locked(userId, m.list.id, row.id, async (tx, current) => {
      const have = await myPlaceFor(tx, userId, current);
      if (have) return { placeId: have, created: false };
      const saved = await saveAsOwn(tx, userId, current, categoryId, null);
      return { placeId: saved.row.id, created: true };
    });
    return c.json<ListSaveResponse>({ placeId }, created ? 201 : 200);
  });

  /** "Segna come visitato" on a place the caller does not have: place, visit and link together or not at all. */
  r.post('/:id/places/:placeId/visit', async (c) => {
    const { userId, m, row } = await rowOf(c);
    const { categoryId, visit } = await parseBody(c, listVisitInput);
    const result = await locked(userId, m.list.id, row.id, async (tx, current) => {
      if (await myPlaceFor(tx, userId, current)) throw new ApiException(409, 'list_place_linked');
      const saved = await saveAsOwn(tx, userId, current, categoryId, visit);
      return { placeId: saved.row.id, visitId: saved.visitId! };
    });
    return c.json<ListVisitResponse>(result, 201);
  });

  r.put('/:id/places/:placeId/link', async (c) => {
    const { userId, m, row } = await rowOf(c);
    const { placeId } = await parseBody(c, listLinkPlaceInput);
    await locked(userId, m.list.id, row.id, async (tx) => {
      const [own] = await tx
        .select({ id: places.id })
        .from(places)
        .where(and(eq(places.id, placeId), eq(places.userId, userId), isNull(places.deletedAt)));
      if (!own) throw new ApiException(404, 'not_found');
      await setLink(tx, { listPlaceId: row.id, listId: m.list.id, userId, placeId: own.id });
    });
    return c.json<ListPlaceDetail>(await detail(userId, m, row.id));
  });

  r.delete('/:id/places/:placeId/link', async (c) => {
    const { userId, m, row } = await rowOf(c);
    await db
      .delete(listPlaceLinks)
      .where(and(eq(listPlaceLinks.listPlaceId, row.id), eq(listPlaceLinks.userId, userId)));
    return c.json<ListPlaceDetail>(await detail(userId, m, row.id));
  });

  return r;
}
