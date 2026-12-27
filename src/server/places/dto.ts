import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { PhotoDto, PlaceDto, PlaceSummary } from '@shared/places';
import { TRASH_DAYS } from '@shared/places';
import { fromCents, fromHalves, type ReceiptDto, type SpendingDto, type VisitDto } from '@shared/visits';
import type { Database } from '../db/client';
import { placePhotos, placeVisits, type places } from '../db/schema';
import { ApiException } from '../http/errors';

export type PlaceRow = typeof places.$inferSelect;
export type PhotoRow = typeof placePhotos.$inferSelect;
export type VisitRow = typeof placeVisits.$inferSelect;

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A malformed id can never match anything: same answer as a missing one. */
export function idParam(value: string | undefined): string {
  if (!value || !UUID.test(value)) throw new ApiException(404, 'not_found');
  return value;
}

export const photoDto = (p: Pick<PhotoRow, 'id' | 'width' | 'height'>): PhotoDto => ({
  id: p.id,
  width: p.width,
  height: p.height,
  url: `/api/photos/${p.id}`,
  thumbUrl: `/api/photos/${p.id}?size=thumb`,
});

export const byOrder = [asc(placePhotos.sortOrder), asc(placePhotos.createdAt), asc(placePhotos.id)] as const;
/** Newest visit first: latest day (undated last), then latest created. */
export const visitsNewestFirst = [
  sql`${placeVisits.visitedOn} desc nulls last`,
  desc(placeVisits.createdAt),
  asc(placeVisits.id),
] as const;

type Reader = Pick<Database, 'select'>;

/** Photos of the place itself (not of a visit), in display order. */
export async function photosOf(db: Reader, placeId: string): Promise<PhotoRow[]> {
  return db
    .select()
    .from(placePhotos)
    .where(and(eq(placePhotos.placeId, placeId), isNull(placePhotos.visitId)))
    .orderBy(...byOrder);
}

/** Photos of one visit, in display order. */
export async function visitPhotosOf(db: Reader, visitId: string): Promise<PhotoRow[]> {
  return db
    .select()
    .from(placePhotos)
    .where(eq(placePhotos.visitId, visitId))
    .orderBy(...byOrder);
}

/** Cover of each place: first photo of the most recent visit that has photos, else the first own photo. */
export async function coversOf(db: Reader, placeIds: string[]): Promise<Map<string, PhotoDto>> {
  const covers = new Map<string, PhotoDto>();
  if (placeIds.length === 0) return covers;
  const rows = await db
    .select({ photo: placePhotos, visitedOn: placeVisits.visitedOn, visitCreatedAt: placeVisits.createdAt })
    .from(placePhotos)
    .leftJoin(placeVisits, eq(placeVisits.id, placePhotos.visitId))
    .where(inArray(placePhotos.placeId, placeIds))
    .orderBy(...byOrder);
  const best = new Map<string, { visitedOn: string | null; created: number; photo: PhotoRow }>();
  const own = new Map<string, PhotoRow>();
  for (const row of rows) {
    const placeId = row.photo.placeId;
    if (row.photo.visitId === null) {
      if (!own.has(placeId)) own.set(placeId, row.photo);
      continue;
    }
    const candidate = { visitedOn: row.visitedOn, created: row.visitCreatedAt!.getTime(), photo: row.photo };
    const current = best.get(placeId);
    // Rows come in photo order, so the first photo of a visit wins ties inside the same visit.
    if (!current || isNewerVisit(candidate, current)) best.set(placeId, candidate);
  }
  for (const id of placeIds) {
    const photo = best.get(id)?.photo ?? own.get(id);
    if (photo) covers.set(id, photoDto(photo));
  }
  return covers;
}

function isNewerVisit(
  a: { visitedOn: string | null; created: number },
  b: { visitedOn: string | null; created: number },
): boolean {
  if (a.visitedOn !== b.visitedOn) {
    if (a.visitedOn === null) return false;
    if (b.visitedOn === null) return true;
    return a.visitedOn > b.visitedOn;
  }
  return a.created > b.created;
}

export function summaryOf(row: PlaceRow, cover: PhotoDto | null): PlaceSummary {
  return {
    id: row.id,
    name: row.name,
    categoryId: row.categoryId,
    status: row.status,
    rating: row.rating === null ? null : fromHalves(row.rating),
    visitCount: row.visitCount,
    city: row.city,
    lastVisitedOn: row.visitedOn,
    cover,
    hasCoords: row.lat !== null,
    tags: row.tags,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export const receiptDto = (
  v: Pick<VisitRow, 'id' | 'receiptWidth' | 'receiptHeight' | 'receiptKey'>,
): ReceiptDto | null =>
  v.receiptKey === null
    ? null
    : {
        width: v.receiptWidth!,
        height: v.receiptHeight!,
        url: `/api/visits/${v.id}/receipt`,
        thumbUrl: `/api/visits/${v.id}/receipt?size=thumb`,
      };

export function visitDtoOf(row: VisitRow, photos: PhotoRow[]): VisitDto {
  return {
    id: row.id,
    placeId: row.placeId,
    visitedOn: row.visitedOn,
    rating: fromHalves(row.rating),
    review: row.review,
    spent: row.spentCents === null ? null : fromCents(row.spentCents),
    currency: row.currency,
    photos: photos.map(photoDto),
    receipt: receiptDto(row),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Average spent per currency over the visits with an amount, rounded to the cent. Most used currency first. */
export function spendingOf(visits: Pick<VisitRow, 'spentCents' | 'currency'>[]): SpendingDto[] {
  const groups = new Map<string, { sum: number; count: number }>();
  for (const v of visits) {
    if (v.spentCents === null || v.currency === null) continue;
    const g = groups.get(v.currency) ?? { sum: 0, count: 0 };
    g.sum += v.spentCents;
    g.count += 1;
    groups.set(v.currency, g);
  }
  return [...groups.entries()]
    .map(([currency, g]) => ({ currency, average: fromCents(Math.round(g.sum / g.count)), count: g.count }))
    .sort((a, b) => b.count - a.count || a.currency.localeCompare(b.currency));
}

/** Visits of a place (newest first) with their photos. */
export async function visitsOf(db: Reader, placeId: string): Promise<{ rows: VisitRow[]; dtos: VisitDto[] }> {
  const rows = await db
    .select()
    .from(placeVisits)
    .where(eq(placeVisits.placeId, placeId))
    .orderBy(...visitsNewestFirst);
  const photos = rows.length
    ? await db
        .select()
        .from(placePhotos)
        .where(
          inArray(
            placePhotos.visitId,
            rows.map((v) => v.id),
          ),
        )
        .orderBy(...byOrder)
    : [];
  return {
    rows,
    dtos: rows.map((v) =>
      visitDtoOf(
        v,
        photos.filter((p) => p.visitId === v.id),
      ),
    ),
  };
}

export function placeDtoOf(
  row: PlaceRow,
  photos: PhotoRow[],
  visits: { rows: VisitRow[]; dtos: VisitDto[] },
): PlaceDto {
  return {
    id: row.id,
    name: row.name,
    categoryId: row.categoryId,
    status: row.status,
    rating: row.rating === null ? null : fromHalves(row.rating),
    visitCount: row.visitCount,
    lastVisitedOn: row.visitedOn,
    notes: row.notes,
    address: row.address,
    city: row.city,
    mapUrl: row.mapUrl,
    phone: row.phone,
    website: row.website,
    tags: row.tags,
    coords: row.lat !== null && row.lng !== null ? { lat: row.lat, lng: row.lng } : null,
    photos: photos.map(photoDto),
    visits: visits.dtos,
    spending: spendingOf(visits.rows),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    deletedAt: row.deletedAt ? row.deletedAt.toISOString() : null,
  };
}

export const purgeAtOf = (deletedAt: Date): string =>
  new Date(deletedAt.getTime() + TRASH_DAYS * 86_400_000).toISOString();
