import { eq, inArray } from 'drizzle-orm';
import type { PlaceDto } from '@shared/places';
import { averageHalves } from '@shared/visits';
import type { Database } from '../db/client';
import { placePhotos, placeVisits, places } from '../db/schema';
import { placeSearchText } from '@shared/text';
import { byOrder, photosOf, placeDtoOf, visitDtoOf, visitsNewestFirst, visitsOf, type PlaceRow } from './dto';

/** A transaction or the database: both can read and update. */
export type Writer = Pick<Database, 'select' | 'update'>;

export interface VisitAggregate {
  visitCount: number;
  /** Average of the visit ratings in half stars (1-10), null without visits. */
  rating: number | null;
  /** Latest visit day; null when no visit has a day. */
  visitedOn: string | null;
  status: 'to_visit' | 'visited';
}

/** What a place shows given its visits (half stars): count, average rating, latest day, status. */
export function aggregateVisits(visits: readonly { rating: number; visitedOn: string | null }[]): VisitAggregate {
  const days = visits.map((v) => v.visitedOn).filter((d): d is string => d !== null);
  return {
    visitCount: visits.length,
    rating: averageHalves(visits.map((v) => v.rating)),
    // ISO dates sort as text.
    visitedOn: days.length ? days.reduce((a, b) => (a >= b ? a : b)) : null,
    status: visits.length > 0 ? 'visited' : 'to_visit',
  };
}

/**
 * Brings the derived fields of a place in line with its visits: visit_count, rating (average), visited_on,
 * status, search_text (name, city, notes, tags and every visit review) and updated_at. Call it inside the same
 * transaction as every visit write and every place update. The caller locks the place row first.
 */
export async function recomputePlace(tx: Writer, placeId: string, at: Date = new Date()): Promise<PlaceRow> {
  const [place] = await tx.select().from(places).where(eq(places.id, placeId));
  if (!place) throw new Error(`recomputePlace: place ${placeId} not found`);
  const visits = await tx
    .select({ rating: placeVisits.rating, visitedOn: placeVisits.visitedOn, review: placeVisits.review })
    .from(placeVisits)
    .where(eq(placeVisits.placeId, placeId));
  const agg = aggregateVisits(visits);
  const [row] = await tx
    .update(places)
    .set({
      ...agg,
      searchText: placeSearchText({
        name: place.name,
        city: place.city,
        notes: place.notes,
        tags: place.tags,
        reviews: visits.map((v) => v.review),
      }),
      updatedAt: at,
    })
    .where(eq(places.id, placeId))
    .returning();
  return row!;
}

/** Full detail of a place: own photos, visits with their photos and receipt, spending. */
export async function placeDetail(db: Pick<Database, 'select'>, row: PlaceRow): Promise<PlaceDto> {
  const [photos, visits] = await Promise.all([photosOf(db, row.id), visitsOf(db, row.id)]);
  return placeDtoOf(row, photos, visits);
}

/** The same detail for many places with two queries, without the receipts: the copy kept on a device. */
export async function placeDetailsForCopy(db: Pick<Database, 'select'>, rows: PlaceRow[]): Promise<PlaceDto[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((p) => p.id);
  const [visits, photos] = await Promise.all([
    db
      .select()
      .from(placeVisits)
      .where(inArray(placeVisits.placeId, ids))
      .orderBy(...visitsNewestFirst),
    db
      .select()
      .from(placePhotos)
      .where(inArray(placePhotos.placeId, ids))
      .orderBy(...byOrder),
  ]);
  const visitsBy = Map.groupBy(visits, (v) => v.placeId);
  const photosBy = Map.groupBy(photos, (p) => p.visitId ?? p.placeId);
  return rows.map((row) => {
    const own = visitsBy.get(row.id) ?? [];
    return placeDtoOf(row, photosBy.get(row.id) ?? [], {
      rows: own,
      dtos: own.map((v) => ({ ...visitDtoOf(v, photosBy.get(v.id) ?? []), receipt: null })),
    });
  });
}
