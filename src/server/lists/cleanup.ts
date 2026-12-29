import { lt, lte } from 'drizzle-orm';
import { LIST_REMOVED_KEEP_HOURS } from '@shared/lists';
import type { Database } from '../db/client';
import { listInvites, listPlaces, lists } from '../db/schema';

export const removedCutoff = (now: Date) => new Date(now.getTime() - LIST_REMOVED_KEEP_HOURS * 3_600_000);

/** Expired invites and links, and removed places nobody can bring back any more. Returns how many rows. */
export async function purgeLists(db: Database, now: Date): Promise<number> {
  const invites = await db.delete(listInvites).where(lte(listInvites.expiresAt, now)).returning({ id: listInvites.id });
  const links = await db
    .update(lists)
    .set({ inviteHash: null, inviteBox: null, inviteExpiresAt: null })
    .where(lte(lists.inviteExpiresAt, now))
    .returning({ id: lists.id });
  const places = await db
    .delete(listPlaces)
    .where(lt(listPlaces.removedAt, removedCutoff(now)))
    .returning({ id: listPlaces.id });
  return invites.length + links.length + places.length;
}
