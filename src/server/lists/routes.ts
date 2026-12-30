import { and, asc, count, eq, gt, inArray, isNull } from 'drizzle-orm';
import { Hono } from 'hono';
import {
  LISTS_OWNED_MAX,
  listCreateInput,
  listRenameInput,
  listSharingInput,
  type ListDetail,
  type ListsResponse,
} from '@shared/lists';
import { requireAuth, requireCan } from '../authz/middleware';
import type { AuthDeps } from '../auth/context';
import { listInvites, listMembers, listPlaces, lists, users } from '../db/schema';
import type { AppEnv } from '../http/env';
import { ApiException } from '../http/errors';
import { parseBody } from '../http/validate';
import { assertOwner, lockedMembership, membership, type Membership } from './access';
import { me, memberOf } from './context';
import { createListCopyRoutes } from './copy-routes';
import { isNewFor, membersOf, personColumns, personOf } from './dto';
import { handOverList } from './handover';
import { createInviteRoutes } from './invite-routes';
import { createListMediaRoutes } from './media-routes';
import { visibleLinks } from './opinions';
import { createListPlaceRoutes } from './place-routes';

/** Mounted at /api/lists. */
export function createListRoutes(deps: AuthDeps) {
  const { db, now } = deps;
  const r = new Hono<AppEnv>();
  r.use('*', requireAuth, requireCan('list.use', now));

  async function detailOf(userId: string, m: Membership): Promise<ListDetail> {
    const { list, member, isOwner } = m;
    const [members, [places], invites] = await Promise.all([
      membersOf(db, [list]),
      db
        .select({ n: count() })
        .from(listPlaces)
        .where(and(eq(listPlaces.listId, list.id), isNull(listPlaces.removedAt))),
      isOwner
        ? db
            .select()
            .from(listInvites)
            .where(and(eq(listInvites.listId, list.id), gt(listInvites.expiresAt, now())))
            .orderBy(asc(listInvites.createdAt), asc(listInvites.id))
        : null,
    ]);
    return {
      id: list.id,
      name: list.name,
      isOwner,
      members: members.get(list.id)!,
      shareOpinions: member.shareOpinions,
      placeCount: places!.n,
      invites: invites?.map((i) => ({ id: i.id, username: i.username, expiresAt: i.expiresAt.toISOString() })) ?? null,
      linkExpiresAt:
        isOwner && list.inviteExpiresAt && list.inviteExpiresAt > now() ? list.inviteExpiresAt.toISOString() : null,
    };
  }

  /** My lists, and the invites waiting for me. */
  async function indexOf(userId: string): Promise<ListsResponse> {
    const mine = await db
      .select({ id: lists.id, name: lists.name, ownerId: lists.ownerId, lastSeenAt: listMembers.lastSeenAt })
      .from(listMembers)
      .innerJoin(lists, eq(lists.id, listMembers.listId))
      .where(eq(listMembers.userId, userId));
    // Invites of an owner whose account is off wait until it is back.
    const pending = await db
      .select({
        id: listInvites.id,
        listId: lists.id,
        listName: lists.name,
        expiresAt: listInvites.expiresAt,
        owner: personColumns,
      })
      .from(listInvites)
      .innerJoin(lists, eq(lists.id, listInvites.listId))
      .innerJoin(users, eq(users.id, lists.ownerId))
      .where(
        and(
          eq(listInvites.userId, userId),
          isNull(listInvites.refusedAt),
          gt(listInvites.expiresAt, now()),
          eq(users.status, 'active'),
        ),
      )
      .orderBy(asc(listInvites.createdAt), asc(listInvites.id));

    const ids = [...mine.map((l) => l.id), ...pending.map((i) => i.listId)];
    const places = ids.length
      ? await db
          .select({
            id: listPlaces.id,
            listId: listPlaces.listId,
            addedBy: listPlaces.addedBy,
            createdAt: listPlaces.createdAt,
          })
          .from(listPlaces)
          .where(and(inArray(listPlaces.listId, ids), isNull(listPlaces.removedAt)))
      : [];
    const invited = pending.length
      ? await db
          .select({ listId: listMembers.listId, n: count() })
          .from(listMembers)
          .where(
            inArray(
              listMembers.listId,
              pending.map((i) => i.listId),
            ),
          )
          .groupBy(listMembers.listId)
      : [];
    const links = mine.length
      ? await visibleLinks(
          db,
          userId,
          inArray(
            listMembers.listId,
            mine.map((l) => l.id),
          ),
        )
      : [];
    const tried = new Set(links.filter((l) => l.visitCount > 0).map((l) => l.listPlaceId));
    const members = await membersOf(db, mine);
    const placesOf = Map.groupBy(places, (p) => p.listId);

    return {
      lists: mine
        .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
        .map((l) => {
          const rows = placesOf.get(l.id) ?? [];
          return {
            id: l.id,
            name: l.name,
            isOwner: l.ownerId === userId,
            members: members.get(l.id)!,
            placeCount: rows.length,
            triedCount: rows.filter((p) => tried.has(p.id)).length,
            newCount: rows.filter((p) => isNewFor(p, userId, l.lastSeenAt)).length,
          };
        }),
      invites: pending.map((i) => ({
        id: i.id,
        listName: i.listName,
        from: personOf(i.owner, null),
        memberCount: invited.find((x) => x.listId === i.listId)?.n ?? 0,
        placeCount: placesOf.get(i.listId)?.length ?? 0,
        expiresAt: i.expiresAt.toISOString(),
      })),
    };
  }

  // Their fixed paths come before /:id.
  r.route('/', createInviteRoutes(deps));
  r.route('/', createListCopyRoutes(deps));

  r.get('/', async (c) => c.json<ListsResponse>(await indexOf(me(c))));

  r.post('/', async (c) => {
    const userId = me(c);
    const body = await parseBody(c, listCreateInput);
    const t = now();
    const id = await db.transaction(async (tx) => {
      // The user's row, so that two requests at once cannot both take the last place.
      await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for('no key update');
      const [owned] = await tx.select({ n: count() }).from(lists).where(eq(lists.ownerId, userId));
      if (owned!.n >= LISTS_OWNED_MAX) throw new ApiException(409, 'list_limit');
      const [list] = await tx
        .insert(lists)
        .values({ name: body.name, ownerId: userId, createdAt: t, updatedAt: t })
        .returning({ id: lists.id });
      await tx.insert(listMembers).values({
        listId: list!.id,
        userId,
        shareOpinions: body.shareOpinions,
        lastSeenAt: t,
        joinedAt: t,
      });
      return list!.id;
    });
    return c.json<ListDetail>(await detailOf(userId, await membership(db, userId, id)), 201);
  });

  r.get('/:id', async (c) => c.json<ListDetail>(await detailOf(me(c), await memberOf(db, c))));

  r.patch('/:id', async (c) => {
    const userId = me(c);
    const { list } = assertOwner(await memberOf(db, c));
    const { name } = await parseBody(c, listRenameInput);
    await db.update(lists).set({ name, updatedAt: now() }).where(eq(lists.id, list.id));
    return c.json<ListDetail>(await detailOf(userId, await membership(db, userId, list.id)));
  });

  r.delete('/:id', async (c) => {
    const { list } = assertOwner(await memberOf(db, c));
    await db.delete(lists).where(eq(lists.id, list.id));
    return c.body(null, 204);
  });

  /** An explicit call, not a side effect of reading: the app decides when the news have been seen. */
  r.post('/:id/seen', async (c) => {
    const { list } = await memberOf(db, c);
    await db
      .update(listMembers)
      .set({ lastSeenAt: now() })
      .where(and(eq(listMembers.listId, list.id), eq(listMembers.userId, me(c))));
    return c.body(null, 204);
  });

  r.put('/:id/sharing', async (c) => {
    const { list } = await memberOf(db, c);
    const { shareOpinions } = await parseBody(c, listSharingInput);
    await db
      .update(listMembers)
      .set({ shareOpinions })
      .where(and(eq(listMembers.listId, list.id), eq(listMembers.userId, me(c))));
    return c.body(null, 204);
  });

  /** The places stay; the caller's opinions go with their links. An owner hands the list over first. */
  r.post('/:id/leave', async (c) => {
    const userId = me(c);
    const { list } = await memberOf(db, c);
    await db.transaction(async (tx) => {
      const m = await lockedMembership(tx, userId, list.id);
      if (m.isOwner) await handOverList(tx, list.id, userId, { deleteWhenAlone: true });
      await tx.delete(listMembers).where(and(eq(listMembers.listId, list.id), eq(listMembers.userId, userId)));
    });
    return c.body(null, 204);
  });

  r.route('/', createListPlaceRoutes(deps));
  r.route('/', createListMediaRoutes(deps));
  return r;
}
