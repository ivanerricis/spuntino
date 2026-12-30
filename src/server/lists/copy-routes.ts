import { createHash } from 'node:crypto';
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import { Hono } from 'hono';
import {
  offlineListsQuery,
  type OfflineList,
  type OfflineListsDetailsResponse,
  type OfflineListsIndexResponse,
} from '@shared/offline';
import type { ListPerson } from '@shared/lists';
import type { AuthDeps } from '../auth/context';
import type { Database } from '../db/client';
import { listMembers, listPlaceLinks, listPlaces, lists, places, users } from '../db/schema';
import type { AppEnv } from '../http/env';
import { parseQuery } from '../http/validate';
import { APP_VERSION } from '../version';
import { me } from './context';
import { membersOf, personColumns, personOf, placeBaseOf } from './dto';

/**
 * The lists of the caller as the device keeps them, in a fixed number of queries. It never reads anybody else's links
 * or places, so nothing of their opinions can end up in the answer.
 */
async function copiesOf(db: Database, userId: string, ids?: string[]): Promise<OfflineList[]> {
  // Being a member is the condition: the lists of others are not there, like lists that do not exist.
  const mine = await db
    .select({ id: lists.id, name: lists.name, ownerId: lists.ownerId, shareOpinions: listMembers.shareOpinions })
    .from(listMembers)
    .innerJoin(lists, eq(lists.id, listMembers.listId))
    .where(and(eq(listMembers.userId, userId), ids ? inArray(listMembers.listId, ids) : undefined))
    .orderBy(lists.id);
  if (mine.length === 0) return [];
  const listIds = mine.map((l) => l.id);
  const [members, rows, links] = await Promise.all([
    membersOf(db, mine, false),
    db
      .select()
      .from(listPlaces)
      .where(and(inArray(listPlaces.listId, listIds), isNull(listPlaces.removedAt)))
      .orderBy(desc(listPlaces.createdAt), desc(listPlaces.id)),
    db
      .select({ listPlaceId: listPlaceLinks.listPlaceId, placeId: listPlaceLinks.placeId })
      .from(listPlaceLinks)
      .innerJoin(places, and(eq(places.id, listPlaceLinks.placeId), eq(places.userId, userId)))
      .where(and(inArray(listPlaceLinks.listId, listIds), eq(listPlaceLinks.userId, userId), isNull(places.deletedAt))),
  ]);

  const people = new Map<string, ListPerson>();
  for (const { isOwner: _, ...person } of [...members.values()].flat()) people.set(person.userId, person);
  // Who added a place and has left since.
  const gone = [...new Set(rows.flatMap((p) => (p.addedBy && !people.has(p.addedBy) ? [p.addedBy] : [])))];
  if (gone.length) {
    const others = await db.select(personColumns).from(users).where(inArray(users.id, gone));
    for (const u of others) people.set(u.id, personOf(u, null));
  }

  const own = new Map(links.map((l) => [l.listPlaceId, l.placeId]));
  const rowsOf = Map.groupBy(rows, (p) => p.listId);
  return mine.map((l) => ({
    id: l.id,
    name: l.name,
    isOwner: l.ownerId === userId,
    shareOpinions: l.shareOpinions,
    members: members.get(l.id)!,
    places: (rowsOf.get(l.id) ?? []).map((row) => {
      const {
        isNew: _,
        tried: __,
        ...base
      } = placeBaseOf(row, {
        addedBy: row.addedBy ? (people.get(row.addedBy) ?? null) : null,
        isNew: false,
        tried: false,
        myPlaceId: own.get(row.id) ?? null,
      });
      return base;
    }),
  }));
}

/**
 * A digest of exactly what is sent: it changes with that and with the app (a new one may add fields), and stays put
 * when somebody else visits, rates or shares, which it must not give away.
 */
const versionOf = (list: OfflineList) =>
  createHash('sha256')
    .update(JSON.stringify([APP_VERSION, list]))
    .digest('base64url');

/** Mounted with the list routes, which ask for the session and the permission. Before /:id. */
export function createListCopyRoutes({ db }: AuthDeps) {
  const r = new Hono<AppEnv>();

  r.get('/offline', async (c) => {
    const userId = me(c);
    const found = await copiesOf(db, userId);
    return c.json<OfflineListsIndexResponse>({
      userId,
      items: found.map((list) => ({ id: list.id, version: versionOf(list) })),
    });
  });

  r.get('/offline/details', async (c) => {
    const { ids } = parseQuery(c, offlineListsQuery);
    const found = await copiesOf(db, me(c), ids);
    return c.json<OfflineListsDetailsResponse>({
      items: found.map((list) => ({ version: versionOf(list), list })),
    });
  });

  return r;
}
