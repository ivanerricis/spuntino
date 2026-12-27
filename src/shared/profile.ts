/**
 * Profile and map contracts shared by client and server. Only `zod` here.
 * Profile fields are optional and visible only to the user and to admins (docs/analisi.md §22.9).
 * Error messages are i18n keys (profile.errors.*, map.errors.*).
 */
import { z } from 'zod';

/** Food illustrations drawn by the client (src/client/components/avatar). The server only checks the list. */
export const AVATAR_ILLUSTRATIONS = [
  'pizza',
  'gelato',
  'caffe',
  'torta',
  'biscotto',
  'pane',
  'formaggio',
  'avocado',
  'hamburger',
  'pesce',
  'peperoncino',
  'arancia',
] as const;
export type AvatarIllustration = (typeof AVATAR_ILLUSTRATIONS)[number];
export const AVATAR_KINDS = ['initials', 'illustration', 'photo'] as const;
export type AvatarKind = (typeof AVATAR_KINDS)[number];

function optionalText(max: number) {
  return z
    .string()
    .transform((v) => v.normalize('NFC').replace(/\s+/g, ' ').trim())
    .pipe(z.string().max(max, 'profile.errors.too_long'))
    .transform((v) => (v === '' ? null : v))
    .nullable();
}

// ─── Requests ───────────────────────────────────────────────────────────────
/** PUT /api/profile: every field optional; empty string or null clears it. Missing keys keep the value. */
export const profileRequest = z.strictObject({
  displayName: optionalText(40).optional(),
  firstName: optionalText(60).optional(),
  lastName: optionalText(60).optional(),
  homeCity: optionalText(100).optional(),
});
/** PUT /api/profile/avatar: initials or an illustration (photos go through POST /api/profile/avatar/photo). */
export const avatarRequest = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('initials') }),
  z.strictObject({ kind: z.literal('illustration'), key: z.enum(AVATAR_ILLUSTRATIONS, 'profile.errors.invalid') }),
]);
/**
 * GET /api/geocode?q=: address search through the server (Nominatim policy: 1 request/s, real User-Agent).
 * `lat` and `lng` (together) are where the user is, about 1 km precise: the closest results come first.
 */
export const geocodeQuery = z
  .strictObject({
    q: z.string().trim().min(3).max(200),
    lat: z.coerce.number().min(-90).max(90).optional(),
    lng: z.coerce.number().min(-180).max(180).optional(),
  })
  .refine((v) => (v.lat === undefined) === (v.lng === undefined), { path: ['lat'], message: 'auth.errors.invalid' });
/** GET /api/geocode/details: one OpenStreetMap object (node, way, relation), as Photon names it. */
export const osmDetailsQuery = z.strictObject({ osm: z.string().regex(/^[NWR][1-9]\d{0,18}$/) });
/** GET /api/geocode/reverse: the point tapped on the map. */
export const reverseGeocodeQuery = z.strictObject({
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180),
});

/** GET /api/profile/export */
export const exportQuery = z.strictObject({ format: z.enum(['json', 'zip']).default('json') });

export type ProfileRequest = z.input<typeof profileRequest>;
export type AvatarRequest = z.input<typeof avatarRequest>;

// ─── Responses ──────────────────────────────────────────────────────────────
export interface AvatarDto {
  kind: AvatarKind;
  /** Illustration id when kind = 'illustration'. */
  illustration: AvatarIllustration | null;
  /** GET /api/profile/avatar/photo?v=<key> when kind = 'photo' (the key changes on every upload). */
  photoUrl: string | null;
}

/** GET /api/profile, PUT /api/profile, PUT /api/profile/avatar, POST/DELETE /api/profile/avatar/photo */
export interface ProfileDto {
  username: string;
  role: 'user' | 'admin';
  displayName: string | null;
  firstName: string | null;
  lastName: string | null;
  homeCity: string | null;
  avatar: AvatarDto;
  /** Key of the image used for ratings (Settings → Appearance), null if none was uploaded. */
  ratingImage: string | null;
  createdAt: string;
  stats: { places: number; toVisit: number; visited: number; personalCategories: number };
  /** Photos and receipts, the trash included. No limit: null. */
  storage: { usedBytes: number; limitBytes: number | null };
}

/** GET /api/map/config: what the client needs to draw maps. */
export interface MapConfig {
  /** Leaflet tile URL template ({z}/{x}/{y}); its origin is allowed in the CSP img-src. */
  tileUrl: string;
  attribution: string;
  geocodingEnabled: boolean;
  /** Results while typing (GET /api/geocode/suggest) are available. */
  suggestEnabled: boolean;
}

/** GET /api/geocode, /api/geocode/suggest and /api/geocode/reverse */
export interface GeocodeResult {
  label: string;
  /** Name of the place when the result is a venue (e.g. "Pizzeria Sorbillo"), null for plain addresses. */
  name: string | null;
  /** OpenStreetMap kind as "class:type" (e.g. "amenity:restaurant", "shop:bakery"), to guess the category. */
  kind: string | null;
  /** OpenStreetMap cuisine tag, when known (e.g. "pizza", "ice_cream"). */
  cuisine: string | null;
  lat: number;
  lng: number;
  city: string | null;
  address: string | null;
  /** ISO country code, upper case ("IT"), when known: Italian results are listed first. */
  country?: string;
  /** OpenStreetMap object ("N123", "W45", "R6"), from Photon: GET /api/geocode/details reads its tags. */
  osm?: string;
  phone?: string;
  website?: string;
  /** Set when the venue comes from the Overture Maps extract (src/shared/overture.ts), not OpenStreetMap. */
  source?: 'overture';
}
export interface GeocodeResponse {
  results: GeocodeResult[];
}
/** GET /api/geocode/reverse and /api/geocode/details: one result, null when the geocoder knows nothing. */
export interface ReverseGeocodeResponse {
  result: GeocodeResult | null;
}
