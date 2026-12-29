import { and, asc, desc, eq, inArray, ne, or, sql } from 'drizzle-orm';
import type { Database } from '../db/client';
import { listMembers, lists, users } from '../db/schema';

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

/**
 * The one way a list changes owner: to the longest-standing active member, or, with nobody active left, to the
 * longest-standing one. With nobody else at all the list is deleted when asked (leaving, purge) and kept otherwise
 * (a deletion that can still be cancelled). The list row must be locked.
 */
export async function handOverList(tx: Tx, listId: string, fromUserId: string, o: { deleteWhenAlone: boolean }) {
  const [next] = await tx
    .select({ id: listMembers.userId })
    .from(listMembers)
    .innerJoin(users, eq(users.id, listMembers.userId))
    .where(and(eq(listMembers.listId, listId), ne(listMembers.userId, fromUserId)))
    .orderBy(desc(sql`${users.status} = 'active'`), asc(listMembers.joinedAt), asc(listMembers.userId))
    .limit(1);
  if (next) await tx.update(lists).set({ ownerId: next.id }).where(eq(lists.id, listId));
  else if (o.deleteWhenAlone) await tx.delete(lists).where(eq(lists.id, listId));
}

/**
 * Hands over every list the user owns. All the lists they are in are locked, always in the same order, and the owner
 * is read under the lock: two people leaving at once cannot pass a list to each other.
 */
export async function handOverOwnedLists(tx: Tx, userId: string, o: { deleteWhenAlone: boolean }): Promise<void> {
  const memberIn = tx.select({ id: listMembers.listId }).from(listMembers).where(eq(listMembers.userId, userId));
  const rows = await tx
    .select({ id: lists.id, ownerId: lists.ownerId })
    .from(lists)
    .where(or(eq(lists.ownerId, userId), inArray(lists.id, memberIn)))
    .orderBy(asc(lists.id))
    .for('update');
  for (const row of rows) if (row.ownerId === userId) await handOverList(tx, row.id, userId, o);
}
