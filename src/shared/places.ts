/**
 * Place contracts shared by client and server. Only `zod` here.
 * Lists are private: every place belongs to one user. Rules mirror the DB CHECKs (docs/schema-db.md):
 * a rating 1-5 is required when visited and forbidden when still to visit; visitedOn only when visited.
 * Error messages are i18n keys (places.errors.*).
 */
import { z } from 'zod';

export const PLACE_NAME_MAX = 120;
export const PLACE_REVIEW_MAX = 5000;
export const PLACE_ADDRESS_MAX = 200;
export const PLACE_CITY_MAX = 100;
export const PLACE_MAP_URL_MAX = 2048;
export const PLACE_PHOTOS_MAX = 10;
/** Bytes accepted for one uploaded image (photo or avatar) before resizing. */
export const UPLOAD_MAX_BYTES = 10 * 1024 * 1024;
/** Accepted upload types, sniffed from the bytes on the server. HEIC is not supported (iOS converts on upload). */
export const UPLOAD_ACCEPT = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const TRASH_DAYS = 30;
export const PLACE_STATUSES = ['to_visit', 'visited'] as const;
export type PlaceStatus = (typeof PLACE_STATUSES)[number];

const clean = (v: string) => v.normalize('NFC').replace(/\s+/g, ' ').trim();
/** Optional text: trimmed, empty → null. */
function optionalText(max: number, tooLong: string) {
  return z
    .string()
    .transform(clean)
    .pipe(z.string().max(max, tooLong))
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional()
    .transform((v) => v ?? null);
}

export const placeNameSchema = z
  .string()
  .transform(clean)
  .pipe(z.string().min(1, 'places.errors.name_required').max(PLACE_NAME_MAX, 'places.errors.name_too_long'));

/** Review keeps line breaks (only trimmed); empty → null. */
const reviewSchema = z
  .string()
  .transform((v) => v.normalize('NFC').replace(/\r\n?/g, '\n').trim())
  .pipe(z.string().max(PLACE_REVIEW_MAX, 'places.errors.review_too_long'))
  .transform((v) => (v === '' ? null : v))
  .nullable()
  .optional()
  .transform((v) => v ?? null);

/** Only http(s) links; anything else (javascript:, data:, …) is refused. */
const mapUrlSchema = z
  .string()
  .trim()
  .max(PLACE_MAP_URL_MAX, 'places.errors.map_url_invalid')
  .transform((v) => (v === '' ? null : v))
  .refine((v) => {
    if (v === null) return true;
    try {
      const url = new URL(v);
      return url.protocol === 'https:' || url.protocol === 'http:';
    } catch {
      return false;
    }
  }, 'places.errors.map_url_invalid')
  .nullable()
  .optional()
  .transform((v) => v ?? null);

/** ISO date (YYYY-MM-DD), a real calendar day, not after tomorrow (time zones). */
export const visitedOnSchema = z.iso.date('places.errors.date_invalid').refine((v) => {
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  return v <= tomorrow;
}, 'places.errors.date_future');

export const ratingSchema = z.int('places.errors.rating_required').min(1).max(5);

const coordsSchema = z
  .strictObject({
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
  })
  .nullable()
  .optional()
  .transform((v) => v ?? null);

const baseFields = {
  name: placeNameSchema,
  categoryId: z.uuid('places.errors.category_required'),
  review: reviewSchema,
  address: optionalText(PLACE_ADDRESS_MAX, 'places.errors.address_too_long'),
  city: optionalText(PLACE_CITY_MAX, 'places.errors.city_too_long'),
  mapUrl: mapUrlSchema,
  /** Both or neither (DB CHECK places_coords_pair). */
  coords: coordsSchema,
};

/** POST /api/places and PUT /api/places/:id (full replacement; photos are managed separately). */
export const placeInput = z.discriminatedUnion('status', [
  z.strictObject({ ...baseFields, status: z.literal('to_visit') }),
  z.strictObject({
    ...baseFields,
    status: z.literal('visited'),
    rating: ratingSchema,
    visitedOn: visitedOnSchema
      .nullable()
      .optional()
      .transform((v) => v ?? null),
  }),
]);

/** PATCH /api/places/:id/status: the quick "spunta" (or undo) from the list, keeping every other field. */
export const placeStatusRequest = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('to_visit') }),
  z.strictObject({
    status: z.literal('visited'),
    rating: ratingSchema,
    visitedOn: visitedOnSchema
      .nullable()
      .optional()
      .transform((v) => v ?? null),
  }),
]);

export const PLACE_SORTS = ['recent', 'name', 'rating', 'visited'] as const;
export type PlaceSort = (typeof PLACE_SORTS)[number];

/**
 * GET /api/places query string. All filters combine with AND.
 * `q` matches name, city and review ("contains", accents and case ignored).
 * `categoryId` may be a macro-category: then every subcategory under it matches.
 */
export const placeListQuery = z.strictObject({
  q: z.string().trim().max(100).optional(),
  status: z.enum(PLACE_STATUSES).optional(),
  categoryId: z.uuid().optional(),
  city: z.string().trim().max(PLACE_CITY_MAX).optional(),
  minRating: z.coerce.number().int().min(1).max(5).optional(),
  sort: z.enum(PLACE_SORTS).default('recent'),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});

/** GET /api/places/similar: duplicate warning while typing a new place (never blocks). */
export const similarPlacesQuery = z.strictObject({
  name: z.string().trim().min(2).max(PLACE_NAME_MAX),
  city: z.string().trim().max(PLACE_CITY_MAX).optional(),
  /** Exclude the place being edited. */
  excludeId: z.uuid().optional(),
});

/** PUT /api/places/:id/photos/order */
export const photoOrderRequest = z.strictObject({ ids: z.array(z.uuid()).min(1).max(PLACE_PHOTOS_MAX) });

export type PlaceInput = z.input<typeof placeInput>;
export type PlaceStatusRequest = z.input<typeof placeStatusRequest>;
export type PlaceListQuery = z.input<typeof placeListQuery>;
export type SimilarPlacesQuery = z.input<typeof similarPlacesQuery>;
export type PhotoOrderRequest = z.input<typeof photoOrderRequest>;

// ─── Responses ──────────────────────────────────────────────────────────────
export interface PhotoDto {
  id: string;
  width: number;
  height: number;
  /** GET /api/photos/:id (full, max 1600 px) and ?size=thumb (max 480 px). Same-origin, cookie auth. */
  url: string;
  thumbUrl: string;
}

/** One row of a list. */
export interface PlaceSummary {
  id: string;
  name: string;
  categoryId: string;
  status: PlaceStatus;
  rating: number | null;
  city: string | null;
  visitedOn: string | null;
  /** First photo, if any. */
  cover: PhotoDto | null;
  hasCoords: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PlaceDto {
  id: string;
  name: string;
  categoryId: string;
  status: PlaceStatus;
  rating: number | null;
  review: string | null;
  visitedOn: string | null;
  address: string | null;
  city: string | null;
  mapUrl: string | null;
  coords: { lat: number; lng: number } | null;
  photos: PhotoDto[];
  createdAt: string;
  updatedAt: string;
  /** Set only for places in the trash (GET /api/places/trash and detail of a trashed place). */
  deletedAt: string | null;
}

/** GET /api/places */
export interface PlaceListResponse {
  items: PlaceSummary[];
  /** Matches for the filters, ignoring offset/limit. */
  total: number;
  /** Counts for the caller's whole list (not filtered), for tabs and empty states. */
  counts: { toVisit: number; visited: number };
}

/** GET /api/places/similar */
export interface SimilarPlacesResponse {
  items: Pick<PlaceSummary, 'id' | 'name' | 'city' | 'status' | 'categoryId'>[];
}

/** GET /api/places/cities: distinct cities of the caller's places, for the filter. */
export interface CitiesResponse {
  cities: string[];
}

/** GET /api/places/trash: newest first; each item is purged at deletedAt + 30 days. */
export interface TrashResponse {
  items: (PlaceSummary & { deletedAt: string; purgeAt: string })[];
}
