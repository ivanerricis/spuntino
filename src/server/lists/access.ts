import { and, eq } from 'drizzle-orm';
import type { Database } from '../db/client';
import { listMembers, lists } from '../db/schema';
import { ApiException } from '../http/errors';

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

export interface Membership {
  list: typeof lists.$inferSelect;
  member: typeof listMembers.$inferSelect;
  isOwner: boolean;
}

/** The one gate to a list: for who is not in it, a list that exists and one that does not get the same 404. */
export async function membership(db: Pick<Database, 'select'>, userId: string, listId: string): Promise<Membership> {
  const [row] = await db
    .select({ list: lists, member: listMembers })
    .from(listMembers)
    .innerJoin(lists, eq(lists.id, listMembers.listId))
    .where(and(eq(listMembers.listId, listId), eq(listMembers.userId, userId)));
  if (!row) throw new ApiException(404, 'not_found');
  return { ...row, isOwner: row.list.ownerId === userId };
}

/** Renaming, deleting, inviting and removing people belong to the owner; the others know the list exists. */
export function assertOwner(m: Membership): Membership {
  if (!m.isOwner) throw new ApiException(403, 'auth.forbidden');
  return m;
}

/**
 * Holds the list's row until the transaction ends, so that limits are counted one request at a time. False when the
 * list is gone.
 */
export async function lockList(tx: Tx, listId: string): Promise<boolean> {
  const rows = await tx.select({ id: lists.id }).from(lists).where(eq(lists.id, listId)).for('update');
  return rows.length > 0;
}

/** The membership read again under the lock: the caller may have been removed meanwhile. */
export async function lockedMembership(tx: Tx, userId: string, listId: string): Promise<Membership> {
  await lockList(tx, listId);
  return membership(tx, userId, listId);
}
