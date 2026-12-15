import { eq, inArray, asc } from 'drizzle-orm';
import type { PhotoDto, PlaceDto, PlaceSummary } from '@shared/places';
import { TRASH_DAYS } from '@shared/places';
import type { Database } from '../db/client';
import { placePhotos, type places } from '../db/schema';
import { ApiException } from '../http/errors';

export type PlaceRow = typeof places.$inferSelect;
export type PhotoRow = typeof placePhotos.$inferSelect;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

const byOrder = [asc(placePhotos.sortOrder), asc(placePhotos.createdAt), asc(placePhotos.id)] as const;

type Reader = Pick<Database, 'select'>;

export async function photosOf(db: Reader, placeId: string): Promise<PhotoRow[]> {
  return db
    .select()
    .from(placePhotos)
    .where(eq(placePhotos.placeId, placeId))
    .orderBy(...byOrder);
}

/** First photo of each place. */
export async function coversOf(db: Reader, placeIds: string[]): Promise<Map<string, PhotoDto>> {
  const covers = new Map<string, PhotoDto>();
  if (placeIds.length === 0) return covers;
  const rows = await db
    .select()
    .from(placePhotos)
    .where(inArray(placePhotos.placeId, placeIds))
    .orderBy(...byOrder);
  for (const row of rows) if (!covers.has(row.placeId)) covers.set(row.placeId, photoDto(row));
  return covers;
}

export function summaryOf(row: PlaceRow, cover: PhotoDto | null): PlaceSummary {
  return {
    id: row.id,
    name: row.name,
    categoryId: row.categoryId,
    status: row.status,
    rating: row.rating,
    city: row.city,
    visitedOn: row.visitedOn,
    cover,
    hasCoords: row.lat !== null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function placeDtoOf(row: PlaceRow, photos: PhotoRow[]): PlaceDto {
  return {
    id: row.id,
    name: row.name,
    categoryId: row.categoryId,
    status: row.status,
    rating: row.rating,
    review: row.review,
    visitedOn: row.visitedOn,
    address: row.address,
    city: row.city,
    mapUrl: row.mapUrl,
    coords: row.lat !== null && row.lng !== null ? { lat: row.lat, lng: row.lng } : null,
    photos: photos.map(photoDto),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    deletedAt: row.deletedAt ? row.deletedAt.toISOString() : null,
  };
}

export const purgeAtOf = (deletedAt: Date): string =>
  new Date(deletedAt.getTime() + TRASH_DAYS * 86_400_000).toISOString();
