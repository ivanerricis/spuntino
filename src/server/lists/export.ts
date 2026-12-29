import { asc, eq, inArray } from 'drizzle-orm';
import type { Database } from '../db/client';
import { categories, listPlaceLinks, lists, listMembers, users } from '../db/schema';
import { livePlaces } from './dto';

/**
 * The user's lists for their export: the common data, their own choice and links. Of the others only the display
 * name, never a username nor an opinion.
 */
export async function exportLists(
  db: Database,
  userId: string,
  categoryName: (c: typeof categories.$inferSelect | undefined) => string | null,
) {
  const mine = await db
    .select({ list: lists, member: listMembers })
    .from(listMembers)
    .innerJoin(lists, eq(lists.id, listMembers.listId))
    .where(eq(listMembers.userId, userId))
    .orderBy(asc(lists.createdAt), asc(lists.id));
  return Promise.all(
    mine.map(async ({ list, member }) => {
      const [members, rows, links] = await Promise.all([
        db
          .select({ id: users.id, name: users.displayName })
          .from(listMembers)
          .innerJoin(users, eq(users.id, listMembers.userId))
          .where(eq(listMembers.listId, list.id))
          .orderBy(asc(listMembers.joinedAt), asc(listMembers.userId)),
        livePlaces(db, list.id),
        db.select().from(listPlaceLinks).where(eq(listPlaceLinks.listId, list.id)),
      ]);
      const used = rows.map((p) => p.categoryId);
      const cats = used.length ? await db.select().from(categories).where(inArray(categories.id, used)) : [];
      const authors = rows.map((p) => p.addedBy).filter((id) => id !== null);
      const people = authors.length
        ? await db.select({ id: users.id, name: users.displayName }).from(users).where(inArray(users.id, authors))
        : [];
      return {
        id: list.id,
        name: list.name,
        owner: list.ownerId === userId,
        shareOpinions: member.shareOpinions,
        joinedAt: member.joinedAt.toISOString(),
        members: members.filter((m) => m.id !== userId).map((m) => m.name),
        places: rows.toReversed().map((p) => ({
          name: p.name,
          categoryName: categoryName(cats.find((c) => c.id === p.categoryId)),
          address: p.address,
          city: p.city,
          mapUrl: p.mapUrl,
          phone: p.phone,
          website: p.website,
          coords: p.lat !== null && p.lng !== null ? { lat: p.lat, lng: p.lng } : null,
          addedByMe: p.addedBy === userId,
          addedBy: people.find((x) => x.id === p.addedBy)?.name ?? null,
          createdAt: p.createdAt.toISOString(),
          myPlaceId: links.find((l) => l.listPlaceId === p.id && l.userId === userId)?.placeId ?? null,
        })),
      };
    }),
  );
}
