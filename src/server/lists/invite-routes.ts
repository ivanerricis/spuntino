/** People of a list: removal, invites by username and the invite link. */
import { and, count, eq, gt, isNull } from 'drizzle-orm';
import { Hono } from 'hono';
import {
  LIST_INVITE_DAYS,
  LIST_LINK_DAYS,
  LIST_MEMBERS_MAX,
  listInviteInput,
  listJoinInput,
  listSharingInput,
  listTokenInput,
  type ListInviteResponse,
  type ListJoinResponse,
  type ListLinkPreview,
  type ListLinkResponse,
} from '@shared/lists';
import type { AuthDeps } from '../auth/context';
import { decrypt, encrypt } from '../auth/secret-box';
import { hashToken, newToken } from '../auth/sessions';
import { reserveAttempt } from '../auth/throttle';
import { THROTTLE_WINDOW_MS } from '../auth/constants';
import type { Database } from '../db/client';
import { listInvites, listMembers, listPlaces, lists, users } from '../db/schema';
import type { AppEnv } from '../http/env';
import { ApiException } from '../http/errors';
import { parseBody } from '../http/validate';
import { idParam } from '../places/dto';
import { assertOwner, lockList, lockedMembership } from './access';
import { me, memberOf } from './context';
import { personColumns, personOf } from './dto';

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

/** Per user and per 10 minutes. Neither is a password: they only stop somebody trying names or links in bulk. */
export const LIST_INVITE_ATTEMPTS = 20;
export const LIST_LINK_ATTEMPTS = 30;

const DAY_MS = 86_400_000;
const NO_LINK = { inviteHash: null, inviteBox: null, inviteExpiresAt: null };
const INVALID_LINK = () => new ApiException(404, 'list_link_invalid');

export function createInviteRoutes({ db, now, secretKey }: AuthDeps) {
  const r = new Hono<AppEnv>();

  async function throttle(key: string, max: number): Promise<void> {
    if ((await reserveAttempt(db, key, now(), max)) === null) {
      throw new ApiException(429, 'rate_limited', { retryAfter: Math.ceil(THROTTLE_WINDOW_MS / 1000) });
    }
  }

  /** Adds the person to a locked list; whoever is already in stays as they are. */
  async function join(tx: Tx, listId: string, userId: string, shareOpinions: boolean): Promise<void> {
    const members = await tx.select({ id: listMembers.userId }).from(listMembers).where(eq(listMembers.listId, listId));
    if (!members.some((m) => m.id === userId)) {
      if (members.length >= LIST_MEMBERS_MAX) throw new ApiException(409, 'list_full');
      const t = now();
      await tx.insert(listMembers).values({ listId, userId, shareOpinions, lastSeenAt: t, joinedAt: t });
    }
    await tx.delete(listInvites).where(and(eq(listInvites.listId, listId), eq(listInvites.userId, userId)));
  }

  // ─── Invites received ─────────────────────────────────────────────────────
  /** A pending invite addressed to the caller. While the owner's account is off it waits. */
  async function ownInvite(reader: Pick<Database, 'select'>, userId: string, id: string) {
    const [row] = await reader
      .select({ id: listInvites.id, listId: listInvites.listId })
      .from(listInvites)
      .innerJoin(lists, eq(lists.id, listInvites.listId))
      .innerJoin(users, eq(users.id, lists.ownerId))
      .where(
        and(
          eq(listInvites.id, id),
          eq(listInvites.userId, userId),
          isNull(listInvites.refusedAt),
          gt(listInvites.expiresAt, now()),
          eq(users.status, 'active'),
        ),
      );
    if (!row) throw new ApiException(404, 'not_found');
    return row;
  }

  r.post('/invites/:inviteId/accept', async (c) => {
    const userId = me(c);
    const inviteId = idParam(c.req.param('inviteId'));
    const { listId } = await ownInvite(db, userId, inviteId);
    const { shareOpinions } = await parseBody(c, listSharingInput);
    await db.transaction(async (tx) => {
      await lockList(tx, listId);
      await ownInvite(tx, userId, inviteId);
      await join(tx, listId, userId, shareOpinions);
    });
    return c.json<ListJoinResponse>({ listId });
  });

  r.post('/invites/:inviteId/refuse', async (c) => {
    const invite = await ownInvite(db, me(c), idParam(c.req.param('inviteId')));
    await db.update(listInvites).set({ refusedAt: now() }).where(eq(listInvites.id, invite.id));
    return c.body(null, 204);
  });

  // ─── Joining by link ──────────────────────────────────────────────────────
  /** Unknown, disabled, expired, or of an owner whose account is off: one answer. */
  async function linkedList(token: string) {
    const [row] = await db
      .select({ list: lists, owner: personColumns })
      .from(lists)
      .innerJoin(users, eq(users.id, lists.ownerId))
      .where(and(eq(lists.inviteHash, hashToken(token)), gt(lists.inviteExpiresAt, now()), eq(users.status, 'active')));
    if (!row) throw INVALID_LINK();
    return row;
  }

  r.post('/link/preview', async (c) => {
    const userId = me(c);
    await throttle(`list:link:${userId}`, LIST_LINK_ATTEMPTS);
    const { token } = await parseBody(c, listTokenInput);
    const { list, owner } = await linkedList(token);
    const members = await db
      .select({ id: listMembers.userId })
      .from(listMembers)
      .where(eq(listMembers.listId, list.id));
    const [places] = await db
      .select({ n: count() })
      .from(listPlaces)
      .where(and(eq(listPlaces.listId, list.id), isNull(listPlaces.removedAt)));
    const inside = members.some((m) => m.id === userId);
    return c.json<ListLinkPreview>({
      name: list.name,
      from: personOf(owner, inside ? list.id : null),
      memberCount: members.length,
      placeCount: places!.n,
      listId: inside ? list.id : null,
    });
  });

  r.post('/link/join', async (c) => {
    const userId = me(c);
    await throttle(`list:link:${userId}`, LIST_LINK_ATTEMPTS);
    const { token, shareOpinions } = await parseBody(c, listJoinInput);
    const { list } = await linkedList(token);
    await db.transaction(async (tx) => {
      await lockList(tx, list.id);
      // The link may have been disabled while waiting.
      const [still] = await tx.select({ hash: lists.inviteHash }).from(lists).where(eq(lists.id, list.id));
      if (still?.hash !== hashToken(token)) throw INVALID_LINK();
      await join(tx, list.id, userId, shareOpinions);
    });
    return c.json<ListJoinResponse>({ listId: list.id });
  });

  // ─── The owner's side ─────────────────────────────────────────────────────
  r.post('/:id/invites', async (c) => {
    const userId = me(c);
    const { list } = assertOwner(await memberOf(db, c));
    const { username } = await parseBody(c, listInviteInput);
    await throttle(`list:invite:${userId}`, LIST_INVITE_ATTEMPTS);
    const result = await db.transaction(async (tx): Promise<ListInviteResponse> => {
      assertOwner(await lockedMembership(tx, userId, list.id));
      const [account] = await tx.select({ id: users.id }).from(users).where(eq(users.username, username));
      if (account) {
        const [inside] = await tx
          .select({ id: listMembers.userId })
          .from(listMembers)
          .where(and(eq(listMembers.listId, list.id), eq(listMembers.userId, account.id)));
        if (inside) return { status: 'already_member' };
      }
      const t = now();
      const sent = {
        userId: account?.id ?? null,
        refusedAt: null,
        createdAt: t,
        expiresAt: new Date(t.getTime() + LIST_INVITE_DAYS * DAY_MS),
      };
      // The same row, and so the same answer, whether or not anybody has that name.
      const [row] = await tx
        .insert(listInvites)
        .values({ listId: list.id, username, ...sent })
        .onConflictDoUpdate({ target: [listInvites.listId, listInvites.username], set: sent })
        .returning({ id: listInvites.id });
      return { status: 'sent', invite: { id: row!.id, username, expiresAt: sent.expiresAt.toISOString() } };
    });
    return c.json<ListInviteResponse>(result);
  });

  r.delete('/:id/invites/:inviteId', async (c) => {
    const { list } = assertOwner(await memberOf(db, c));
    const inviteId = idParam(c.req.param('inviteId'));
    const removed = await db
      .delete(listInvites)
      .where(and(eq(listInvites.id, inviteId), eq(listInvites.listId, list.id)))
      .returning({ id: listInvites.id });
    if (removed.length === 0) throw new ApiException(404, 'not_found');
    return c.body(null, 204);
  });

  /** The current link while it is valid, else a new one. */
  r.post('/:id/link', async (c) => {
    const userId = me(c);
    const { list } = assertOwner(await memberOf(db, c));
    const link = await db.transaction(async (tx): Promise<ListLinkResponse> => {
      const current = assertOwner(await lockedMembership(tx, userId, list.id)).list;
      const t = now();
      if (current.inviteBox && current.inviteExpiresAt! > t) {
        try {
          return { token: decrypt(secretKey, current.inviteBox), expiresAt: current.inviteExpiresAt!.toISOString() };
        } catch {
          // APP_SECRET_KEY changed: the old link cannot be shown again, a new one replaces it.
        }
      }
      const token = newToken();
      const expiresAt = new Date(t.getTime() + LIST_LINK_DAYS * DAY_MS);
      await tx
        .update(lists)
        .set({ inviteHash: hashToken(token), inviteBox: encrypt(secretKey, token), inviteExpiresAt: expiresAt })
        .where(eq(lists.id, list.id));
      return { token, expiresAt: expiresAt.toISOString() };
    });
    return c.json<ListLinkResponse>(link);
  });

  r.delete('/:id/link', async (c) => {
    const { list } = assertOwner(await memberOf(db, c));
    await db.update(lists).set(NO_LINK).where(eq(lists.id, list.id));
    return c.body(null, 204);
  });

  /** Their places stay, their opinions go; the link goes too, or they could come back through it. */
  r.delete('/:id/members/:userId', async (c) => {
    const userId = me(c);
    const { list } = assertOwner(await memberOf(db, c));
    const target = idParam(c.req.param('userId')).toLowerCase();
    if (target === userId) throw new ApiException(409, 'self_action');
    await db.transaction(async (tx) => {
      assertOwner(await lockedMembership(tx, userId, list.id));
      const removed = await tx
        .delete(listMembers)
        .where(and(eq(listMembers.listId, list.id), eq(listMembers.userId, target)))
        .returning({ id: listMembers.userId });
      if (removed.length === 0) throw new ApiException(404, 'not_found');
      await tx.delete(listInvites).where(and(eq(listInvites.listId, list.id), eq(listInvites.userId, target)));
      await tx.update(lists).set(NO_LINK).where(eq(lists.id, list.id));
    });
    return c.body(null, 204);
  });

  return r;
}
