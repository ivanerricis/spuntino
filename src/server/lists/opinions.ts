/**
 * The ONE place that decides whose opinions a viewer sees on a list: their own always; somebody else's only while
 * that person is a member, shares, has an active account and their linked place is not in the trash. Counts, filters,
 * details and photos all go through here, so nothing can tell that a person who does not share has been somewhere.
 */
import { and, asc, eq, inArray, isNotNull, isNull, or, type SQL } from 'drizzle-orm';
import type { Database } from '../db/client';
import { listMembers, listPlaceLinks, listPlaces, placePhotos, placeVisits, places, users } from '../db/schema';
import { byOrder, visitsNewestFirst } from '../places/dto';

type Reader = Pick<Database, 'select'>;

const visibleTo = (viewerId: string): SQL =>
  and(
    isNull(places.deletedAt),
    isNull(listPlaces.removedAt),
    or(eq(listPlaceLinks.userId, viewerId), and(eq(listMembers.shareOpinions, true), eq(users.status, 'active'))),
  )!;

/** The links whose owner's opinion the viewer may see (the viewer's own are their `myPlaceId`). */
export function visibleLinks(db: Reader, viewerId: string, where: SQL) {
  return db
    .select({
      listId: listPlaceLinks.listId,
      listPlaceId: listPlaceLinks.listPlaceId,
      userId: listPlaceLinks.userId,
      placeId: listPlaceLinks.placeId,
      /** Average of that person's visits in half stars; null without visits. */
      rating: places.rating,
      visitCount: places.visitCount,
    })
    .from(listPlaceLinks)
    .innerJoin(listPlaces, eq(listPlaces.id, listPlaceLinks.listPlaceId))
    .innerJoin(
      listMembers,
      and(eq(listMembers.listId, listPlaceLinks.listId), eq(listMembers.userId, listPlaceLinks.userId)),
    )
    .innerJoin(users, eq(users.id, listPlaceLinks.userId))
    .innerJoin(places, and(eq(places.id, listPlaceLinks.placeId), eq(places.userId, listPlaceLinks.userId)))
    .where(and(where, visibleTo(viewerId)))
    .orderBy(asc(listMembers.joinedAt), asc(listMembers.userId));
}

export type VisibleLink = Awaited<ReturnType<typeof visibleLinks>>[number];

/** Visits and their photos of places already found visible by visibleLinks. Never money, receipts or notes. */
export async function visibleVisits(db: Reader, links: VisibleLink[]) {
  const placeIds = links.map((l) => l.placeId);
  if (placeIds.length === 0) return { visits: [], photos: [] };
  const visits = await db
    .select({
      id: placeVisits.id,
      placeId: placeVisits.placeId,
      visitedOn: placeVisits.visitedOn,
      rating: placeVisits.rating,
      review: placeVisits.review,
    })
    .from(placeVisits)
    .where(inArray(placeVisits.placeId, placeIds))
    .orderBy(...visitsNewestFirst);
  const photos = await db
    .select({
      id: placePhotos.id,
      visitId: placePhotos.visitId,
      width: placePhotos.width,
      height: placePhotos.height,
    })
    .from(placePhotos)
    .where(and(inArray(placePhotos.placeId, placeIds), isNotNull(placePhotos.visitId)))
    .orderBy(...byOrder);
  return { visits, photos };
}

/** A visit photo the viewer may see on this list; photos of a place itself are not opinions. */
export async function visiblePhoto(db: Reader, viewerId: string, listId: string, photoId: string) {
  const [row] = await db
    .select({ placeId: placePhotos.placeId, fileKey: placePhotos.fileKey })
    .from(placePhotos)
    .innerJoin(listPlaceLinks, eq(listPlaceLinks.placeId, placePhotos.placeId))
    .innerJoin(listPlaces, eq(listPlaces.id, listPlaceLinks.listPlaceId))
    .innerJoin(
      listMembers,
      and(eq(listMembers.listId, listPlaceLinks.listId), eq(listMembers.userId, listPlaceLinks.userId)),
    )
    .innerJoin(users, eq(users.id, listPlaceLinks.userId))
    .innerJoin(places, and(eq(places.id, listPlaceLinks.placeId), eq(places.userId, listPlaceLinks.userId)))
    .where(
      and(
        eq(placePhotos.id, photoId),
        eq(listPlaceLinks.listId, listId),
        isNotNull(placePhotos.visitId),
        visibleTo(viewerId),
      ),
    );
  return row ?? null;
}
