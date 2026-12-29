/**
 * Place contracts shared by client and server. Only `zod` here.
 * Lists are private: every place belongs to one user. A place is visited when it has at least one visit
 * (src/shared/visits.ts); its rating is the average of the visits and visitedOn the day of the last one.
 * Error messages are i18n keys (places.errors.*).
 */
import { z } from 'zod';
import { phoneSchema, websiteSchema } from './contacts';
import { longText, visitInput, type SpendingDto, type VisitDto } from './visits';

export const PLACE_NAME_MAX = 120;
/** Notes of a place (any status): what to try, who suggested it… */
export const PLACE_NOTES_MAX = 5000;
export const PLACE_ADDRESS_MAX = 200;
export const PLACE_CITY_MAX = 100;
export const PLACE_MAP_URL_MAX = 2048;
export const PLACE_PHOTOS_MAX = 10;
export const TAG_MAX = 30;
export const TAGS_MAX = 10;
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

/** A tag as it is kept: one line, no commas (they separate the tags in the address of a filtered list). */
export const cleanTag = (v: string) => clean(v.replaceAll(',', ' '));
/** "Con amici" and "con amici" are the same tag. */
export const sameTag = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const tagSchema = z
  .string()
  .transform(cleanTag)
  .pipe(z.string().min(1, 'places.errors.tag_invalid').max(TAG_MAX, 'places.errors.tag_invalid'));
const uniqueTags = (tags: string[]) => tags.filter((x, i) => tags.findIndex((y) => sameTag(x, y)) === i);

export const placeNameSchema = z
  .string()
  .transform(clean)
  .pipe(z.string().min(1, 'places.errors.name_required').max(PLACE_NAME_MAX, 'places.errors.name_too_long'));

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

const coordsSchema = z
  .strictObject({
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
  })
  .nullable()
  .optional()
  .transform((v) => v ?? null);

/** What a place is, without anything of its owner: also the fields of a place in a shared list. */
export const placeCommonFields = {
  name: placeNameSchema,
  categoryId: z.uuid('places.errors.category_required'),
  address: optionalText(PLACE_ADDRESS_MAX, 'places.errors.address_too_long'),
  city: optionalText(PLACE_CITY_MAX, 'places.errors.city_too_long'),
  mapUrl: mapUrlSchema,
  phone: phoneSchema,
  website: websiteSchema,
  /** Both or neither (DB CHECK places_coords_pair). */
  coords: coordsSchema,
};

const baseFields = {
  ...placeCommonFields,
  notes: longText(PLACE_NOTES_MAX, 'places.errors.notes_too_long'),
  /** Left out, the place keeps the ones it has: an app still open from before the tags must not delete them. */
  tags: z.array(tagSchema).max(TAGS_MAX, 'places.errors.tags_too_many').transform(uniqueTags).optional(),
};

/**
 * POST /api/places: a place still to visit, or one already visited with its first visit.
 * Photos and receipts are uploaded afterwards (to the place, or to the visit).
 */
export const placeCreateInput = z.discriminatedUnion('status', [
  z.strictObject({ ...baseFields, status: z.literal('to_visit') }),
  z.strictObject({ ...baseFields, status: z.literal('visited'), firstVisit: visitInput }),
]);

/** How many places of one list can be imported. */
export const IMPORT_MAX_ITEMS = 2000;

/**
 * POST /api/places/import: places saved elsewhere, all still to visit. All of them or none; a long list comes in
 * several requests, each within the size limit of a request body.
 */
const { tags: _tags, phone: _phone, website: _website, ...importFields } = baseFields;
export const placeImportInput = z.strictObject({ items: z.array(z.strictObject(importFields)).min(1).max(100) });

/** POST /api/places/import/check: which of these the user already has. */
export const placeImportCheckInput = z.strictObject({
  items: z
    .array(z.strictObject({ name: placeNameSchema, coords: coordsSchema }))
    .min(1)
    .max(200),
});

/** PUT /api/places/:id: the place's own fields (full replacement); visits are changed through their routes. */
export const placeUpdateInput = z.strictObject(baseFields);

/**
 * Most visited first (visit count, then average rating, then last visit). Visits are added with
 * POST /api/places/:id/visits; DELETE /api/places/:id/visits brings a place back to "to visit".
 */
export const PLACE_SORTS = ['recent', 'name', 'rating', 'visited', 'visits'] as const;
export type PlaceSort = (typeof PLACE_SORTS)[number];
/** Orders of one list: also by distance, which needs `near` and so cannot be a device's default. */
export const LIST_SORTS = [...PLACE_SORTS, 'distance'] as const;
export type ListSort = (typeof LIST_SORTS)[number];

/**
 * GET /api/places query string. All filters combine with AND.
 * `q` matches name, city, notes and the reviews of every visit ("contains", accents and case ignored).
 * `categoryId` may be a macro-category: then every subcategory under it matches.
 * `tags`: only the places that have every one of them.
 * `minRating` compares with the place's average (0.5-5 in steps of 0.5).
 */
const listFilters = {
  q: z.string().trim().max(100).optional(),
  status: z.enum(PLACE_STATUSES).optional(),
  categoryId: z.uuid().optional(),
  city: z.string().trim().max(PLACE_CITY_MAX).optional(),
  minRating: z.coerce
    .number()
    .min(0.5)
    .max(5)
    .refine((v) => Number.isInteger(v * 2))
    .optional(),
  /** Separated by commas; a place must have them all. */
  tags: z
    .string()
    .max(TAGS_MAX * (TAG_MAX + 1))
    .transform((v) => uniqueTags(v.split(',').map(cleanTag).filter(Boolean)))
    .pipe(z.array(z.string().max(TAG_MAX)).max(TAGS_MAX))
    .optional(),
};

export const placeListQuery = z
  .strictObject({
    ...listFilters,
    sort: z.enum(LIST_SORTS).default('recent'),
    /** Where the user is, only for sort=distance: the client sends it rounded to about 100 m. */
    lat: z.coerce.number().min(-90).max(90).optional(),
    lng: z.coerce.number().min(-180).max(180).optional(),
    offset: z.coerce.number().int().min(0).max(100_000).default(0),
    limit: z.coerce.number().int().min(1).max(100).default(30),
  })
  .refine((q) => q.sort !== 'distance' || (q.lat !== undefined && q.lng !== undefined), { path: ['lat'] });

/** GET /api/places/map: the same filters as the list, without order and pages. */
export const placeMapQuery = z.strictObject(listFilters);

/** From how many stars a place counts as a favourite in "Dove mangio stasera?". */
export const FAVORITE_RATING = 4;
export const PICK_SOURCES = ['to_visit', 'favorites'] as const;
export type PickSource = (typeof PICK_SOURCES)[number];

/** GET /api/places/pick: "Dove mangio stasera?", one place at random. */
export const placePickQuery = z.strictObject({
  from: z.enum(PICK_SOURCES),
  categoryId: listFilters.categoryId,
  city: listFilters.city,
  /** The place on screen: it comes out again only when it is the only one. */
  exclude: z.uuid().optional(),
});

/** GET /api/places/similar: duplicate warning while typing a new place (never blocks). */
export const similarPlacesQuery = z.strictObject({
  name: z.string().trim().min(2).max(PLACE_NAME_MAX),
  city: z.string().trim().max(PLACE_CITY_MAX).optional(),
  /** Exclude the place being edited. */
  excludeId: z.uuid().optional(),
});

/** PUT /api/places/:id/photos/order (photos of the place itself, not of a visit). */
export const photoOrderRequest = z.strictObject({ ids: z.array(z.uuid()).min(1).max(PLACE_PHOTOS_MAX) });

export type PlaceCreateInput = z.input<typeof placeCreateInput>;
export type PlaceUpdateInput = z.input<typeof placeUpdateInput>;
export type PlaceImportInput = z.input<typeof placeImportInput>;
export type PlaceImportCheckInput = z.input<typeof placeImportCheckInput>;
export type PlaceListQuery = z.input<typeof placeListQuery>;
export type PlaceMapQuery = z.input<typeof placeMapQuery>;
export type PlacePickQuery = z.input<typeof placePickQuery>;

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
  /** Average of the visits, 0.5-5 in steps of 0.5; null while still to visit. */
  rating: number | null;
  visitCount: number;
  city: string | null;
  /** Day of the most recent visit. */
  lastVisitedOn: string | null;
  /** First photo (most recent visit first, then the place's own), if any. */
  cover: PhotoDto | null;
  hasCoords: boolean;
  tags: string[];
  createdAt: string;
  updatedAt: string;
}

/** A place with a position, as a pin on the map. */
export interface PlacePin extends PlaceSummary {
  coords: { lat: number; lng: number };
}

export interface PlaceMapResponse {
  items: PlacePin[];
  /** Places that match the filters but have no position. */
  withoutPosition: number;
}

/** The places created, in the order they were sent. */
export interface PlaceImportResponse {
  items: { id: string; name: string; hasCoords: boolean }[];
}

/** For every place sent, whether the user already has it. */
export interface PlaceImportCheckResponse {
  existing: boolean[];
}

export interface PlacePickResponse {
  /** With what the link to the maps app needs. Null when no place matches. */
  place: (PlaceSummary & Pick<PlaceDto, 'address' | 'coords'>) | null;
  /** How many places it was picked from. */
  total: number;
}

export interface PlaceDto {
  id: string;
  name: string;
  categoryId: string;
  status: PlaceStatus;
  rating: number | null;
  visitCount: number;
  lastVisitedOn: string | null;
  notes: string | null;
  address: string | null;
  city: string | null;
  mapUrl: string | null;
  phone: string | null;
  website: string | null;
  tags: string[];
  coords: { lat: number; lng: number } | null;
  /** Photos of the place itself (added while still to visit), managed with /api/places/:id/photos. */
  photos: PhotoDto[];
  /** Newest first (visitedOn desc, then createdAt desc), each with its own photos and receipt. */
  visits: VisitDto[];
  spending: SpendingDto[];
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

/** GET /api/places/top: up to 3 places visited at least twice (visits, then rating, then last visit). */
export interface TopPlacesResponse {
  items: PlaceSummary[];
}

/** GET /api/places/cities: distinct cities of the caller's places, for the filter. */
export interface CitiesResponse {
  cities: string[];
}

/** GET /api/places/tags: the ones on the user's places, in alphabetical order. */
export interface TagsResponse {
  tags: string[];
}

/** GET /api/places/trash: newest first; each item is purged at deletedAt + 30 days. */
export interface TrashResponse {
  items: (PlaceSummary & { deletedAt: string; purgeAt: string })[];
}
