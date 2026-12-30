import { and, asc, desc, eq, inArray, isNull } from 'drizzle-orm';
import type { ListMember, ListPerson, ListPlaceBase } from '@shared/lists';
import type { Database } from '../db/client';
import { listMembers, listPlaces, users } from '../db/schema';
import { avatarDto } from '../profile/avatar';

type Reader = Pick<Database, 'select'>;
export type ListPlaceRow = typeof listPlaces.$inferSelect;

/** All the others ever learn of a person. */
export const personColumns = {
  id: users.id,
  username: users.username,
  displayName: users.displayName,
  avatarKind: users.avatarKind,
  avatarKey: users.avatarKey,
};
export type PersonRow = {
  [K in keyof typeof personColumns]: (typeof users.$inferSelect)[K];
};

/** `listId`: the list they share with the viewer, which serves their photo; null shows initials instead. */
export function personOf(u: PersonRow, listId: string | null): ListPerson {
  let avatar = avatarDto(u.avatarKind, u.avatarKey);
  if (avatar.kind === 'photo') {
    avatar = listId
      ? {
          ...avatar,
          photoUrl: `/api/lists/${listId}/members/${u.id}/avatar?v=${encodeURIComponent(u.avatarKey!)}`,
        }
      : { kind: 'initials', illustration: null, photoUrl: null };
  }
  return { userId: u.id, name: u.displayName ?? u.username, avatar };
}

/** The members of each list, longest-standing first. */
export async function membersOf(
  db: Reader,
  owned: { id: string; ownerId: string }[],
  /** False for the copy on the device, which keeps no pictures of others. */
  photos = true,
): Promise<Map<string, ListMember[]>> {
  const out = new Map<string, ListMember[]>(owned.map((l) => [l.id, []]));
  if (owned.length === 0) return out;
  const owners = new Map(owned.map((l) => [l.id, l.ownerId]));
  const rows = await db
    .select({ listId: listMembers.listId, ...personColumns })
    .from(listMembers)
    .innerJoin(users, eq(users.id, listMembers.userId))
    .where(inArray(listMembers.listId, [...owners.keys()]))
    .orderBy(asc(listMembers.joinedAt), asc(listMembers.userId));
  for (const row of rows) {
    out
      .get(row.listId)!
      .push({ ...personOf(row, photos ? row.listId : null), isOwner: owners.get(row.listId) === row.id });
  }
  return out;
}

/** The rows of a list that have not been removed, newest first. */
export function livePlaces(db: Reader, listId: string): Promise<ListPlaceRow[]> {
  return db
    .select()
    .from(listPlaces)
    .where(and(eq(listPlaces.listId, listId), isNull(listPlaces.removedAt)))
    .orderBy(desc(listPlaces.createdAt), desc(listPlaces.id));
}

export const isNewFor = (row: Pick<ListPlaceRow, 'createdAt' | 'addedBy'>, userId: string, lastSeenAt: Date) =>
  row.addedBy !== userId && row.createdAt > lastSeenAt;

export function placeBaseOf(
  row: ListPlaceRow,
  o: { addedBy: ListPerson | null; isNew: boolean; tried: boolean; myPlaceId: string | null },
): ListPlaceBase {
  return {
    id: row.id,
    name: row.name,
    categoryId: row.categoryId,
    address: row.address,
    city: row.city,
    mapUrl: row.mapUrl,
    phone: row.phone,
    website: row.website,
    coords: row.lat !== null && row.lng !== null ? { lat: row.lat, lng: row.lng } : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    ...o,
  };
}
