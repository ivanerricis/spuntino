import { z } from 'zod';
import { PHONE_MAX, WEBSITE_MAX } from './contacts';

/**
 * Extra venues from Overture Maps (places theme), only Meta-sourced ones with confidence >= 0.7.
 * A monthly GitHub Action of the repository extracts one file per Italian region and publishes it as a
 * release "overture-<release>" (never "latest"); servers download the regions the admin picked.
 * This module is the contract between the extraction script, the server and the client.
 */

/** Italian regions, by ISO 3166-2 code. nameKey is the i18n key of the region name. */
export const ITALIAN_REGIONS = [
  { code: 'IT-65', name: 'Abruzzo' },
  { code: 'IT-77', name: 'Basilicata' },
  { code: 'IT-78', name: 'Calabria' },
  { code: 'IT-72', name: 'Campania' },
  { code: 'IT-45', name: 'Emilia-Romagna' },
  { code: 'IT-36', name: 'Friuli-Venezia Giulia' },
  { code: 'IT-62', name: 'Lazio' },
  { code: 'IT-42', name: 'Liguria' },
  { code: 'IT-25', name: 'Lombardia' },
  { code: 'IT-57', name: 'Marche' },
  { code: 'IT-67', name: 'Molise' },
  { code: 'IT-21', name: 'Piemonte' },
  { code: 'IT-75', name: 'Puglia' },
  { code: 'IT-88', name: 'Sardegna' },
  { code: 'IT-82', name: 'Sicilia' },
  { code: 'IT-52', name: 'Toscana' },
  // Overture may split it into the provinces of Bolzano (IT-BZ) and Trento (IT-TN): the extraction merges them.
  { code: 'IT-32', name: 'Trentino-Alto Adige' },
  { code: 'IT-55', name: 'Umbria' },
  { code: 'IT-23', name: "Valle d'Aosta" },
  { code: 'IT-34', name: 'Veneto' },
] as const;
export type RegionCode = (typeof ITALIAN_REGIONS)[number]['code'];
export const REGION_CODES = ITALIAN_REGIONS.map((r) => r.code) as [RegionCode, ...RegionCode[]];
export const regionCode = z.enum(REGION_CODES);
export const regionNameKey = (code: RegionCode) => `admin.overture.regions.${code}`;

/** Thresholds of the extraction (kept here so the docs and the script agree). */
export const OVERTURE_MIN_CONFIDENCE = 0.7;
export const OVERTURE_SOURCE = 'meta';
/** Tag prefix of the data releases on GitHub; the rest of the tag is the Overture release (e.g. 2026-12-16.0). */
export const OVERTURE_TAG_PREFIX = 'overture-';
export const overtureAsset = (code: RegionCode) => `overture-${code}.ndjson.gz`;
/**
 * Phones and websites are in a file of their own: servers older than 1.10 refuse a region file with fields they do
 * not know, and must go on importing the venues.
 */
export const overtureContactsAsset = (code: RegionCode) => `overture-contacts-${code}.ndjson.gz`;
export const OVERTURE_FILE_FORMAT = 1;
/** Limits the server applies to a downloaded region file. */
export const OVERTURE_MAX_FILE_BYTES = 30 * 1024 * 1024;
export const OVERTURE_MAX_ROWS = 300_000;

/**
 * Overture primary categories kept by the extraction, mapped to the OpenStreetMap "class:type" kind and
 * cuisine the client already understands (src/client/lib/osm-category.ts guesses the category from them).
 * Any other category ending in "_restaurant" is kept too, as a restaurant whose cuisine is the prefix.
 */
const CATEGORY_MAP: Record<string, { kind: string; cuisine?: string }> = {
  restaurant: { kind: 'amenity:restaurant' },
  pizza_restaurant: { kind: 'amenity:restaurant', cuisine: 'pizza' },
  pizzeria: { kind: 'amenity:restaurant', cuisine: 'pizza' },
  italian_restaurant: { kind: 'amenity:restaurant', cuisine: 'italian' },
  seafood_restaurant: { kind: 'amenity:restaurant', cuisine: 'seafood' },
  fast_food_restaurant: { kind: 'amenity:fast_food' },
  burger_restaurant: { kind: 'amenity:fast_food', cuisine: 'burger' },
  sandwich_shop: { kind: 'amenity:fast_food', cuisine: 'sandwich' },
  kebab_restaurant: { kind: 'amenity:fast_food', cuisine: 'kebab' },
  food_truck: { kind: 'amenity:fast_food' },
  street_food: { kind: 'amenity:fast_food' },
  ice_cream_shop: { kind: 'amenity:ice_cream' },
  gelato: { kind: 'amenity:ice_cream' },
  frozen_yoghurt_shop: { kind: 'amenity:ice_cream', cuisine: 'frozen_yogurt' },
  cafe: { kind: 'amenity:cafe' },
  coffee_shop: { kind: 'amenity:cafe' },
  bar: { kind: 'amenity:bar' },
  cocktail_bar: { kind: 'amenity:bar' },
  wine_bar: { kind: 'amenity:bar', cuisine: 'wine' },
  pub: { kind: 'amenity:pub' },
  beer_bar: { kind: 'amenity:pub' },
  beer_garden: { kind: 'amenity:biergarten' },
  brewery: { kind: 'craft:brewery' },
  bakery: { kind: 'shop:bakery' },
  pastry_shop: { kind: 'shop:pastry' },
  patisserie_cake_shop: { kind: 'shop:pastry' },
  cake_shop: { kind: 'shop:pastry' },
  dessert_shop: { kind: 'shop:confectionery' },
  candy_store: { kind: 'shop:confectionery' },
  // Gastronomie e salumerie: no built-in category matches, the user picks it.
  delicatessen: { kind: 'shop:deli' },
  wine_shop: { kind: 'shop:wine' },
  winery: { kind: 'shop:wine' },
  // Names found in the real data (release 2026-12) that the first list missed.
  gelato_shop: { kind: 'amenity:ice_cream' },
  steakhouse: { kind: 'amenity:restaurant', cuisine: 'steak_house' },
  diner: { kind: 'amenity:restaurant' },
  bistro: { kind: 'amenity:restaurant' },
  pancake_house: { kind: 'amenity:restaurant' },
  cafeteria: { kind: 'amenity:fast_food' },
  food_truck_stand: { kind: 'amenity:fast_food' },
  gastropub: { kind: 'amenity:pub' },
  irish_pub: { kind: 'amenity:pub' },
  lounge: { kind: 'amenity:bar' },
  hotel_bar: { kind: 'amenity:bar' },
  sports_bar: { kind: 'amenity:bar' },
  tapas_bar: { kind: 'amenity:bar' },
  dive_bar: { kind: 'amenity:bar' },
  bar_tabac: { kind: 'amenity:bar' },
  smoothie_juice_bar: { kind: 'amenity:cafe' },
  tea_room: { kind: 'amenity:cafe' },
  cupcake_shop: { kind: 'shop:pastry' },
  chocolatier: { kind: 'shop:confectionery' },
};

/** Categories other than *_restaurant to extract (the SQL filter of the script uses this list). */
export const OVERTURE_CATEGORIES = Object.keys(CATEGORY_MAP);

/** True when the extraction keeps this primary category. */
export function isFoodCategory(cat: string): boolean {
  return cat in CATEGORY_MAP || /^[a-z_]+_restaurant$/.test(cat);
}

/** Kind and cuisine of an Overture category, null when it is not a food venue. */
export function overtureKind(cat: string): { kind: string; cuisine: string | null } | null {
  const known = CATEGORY_MAP[cat];
  if (known) return { kind: known.kind, cuisine: known.cuisine ?? null };
  const m = /^([a-z_]+)_restaurant$/.exec(cat);
  return m ? { kind: 'amenity:restaurant', cuisine: m[1]! } : null;
}

// ─── Region file (one NDJSON line each, gzip) ────────────────────────────────
export const overtureFileHeader = z.strictObject({
  format: z.literal(OVERTURE_FILE_FORMAT),
  release: z.string().regex(/^\d{4}-\d{2}-\d{2}\.\d+$/),
  region: regionCode,
  count: z.number().int().min(0).max(OVERTURE_MAX_ROWS),
});

const text = (max: number) => z.string().trim().min(1).max(max);
export const overtureFileRow = z.strictObject({
  /** GERS id of the place. */
  id: z.string().regex(/^[0-9a-zA-Z-]{8,64}$/),
  name: text(200),
  /** Overture primary category (e.g. "pizza_restaurant"). */
  cat: z.string().regex(/^[a-z_]{2,64}$/),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  addr: text(300).nullable(),
  city: text(120).nullable(),
  pc: z.string().trim().max(16).nullable(),
});
export type OvertureFileRow = z.infer<typeof overtureFileRow>;

/** A line of the contacts file (same header as the region file): only the venues with a phone or a website. */
export const overtureContactRow = z.strictObject({
  id: overtureFileRow.shape.id,
  phone: text(PHONE_MAX).nullable(),
  website: text(WEBSITE_MAX).nullable(),
});
export type OvertureContactRow = z.infer<typeof overtureContactRow>;

// ─── Admin API ───────────────────────────────────────────────────────────────
export const OVERTURE_REGION_STATUSES = ['pending', 'importing', 'ok', 'failed'] as const;
export type OvertureRegionStatus = (typeof OVERTURE_REGION_STATUSES)[number];
export const OVERTURE_ERROR_CODES = ['network', 'not_found', 'checksum', 'format', 'too_large', 'unknown'] as const;
export type OvertureErrorCode = (typeof OVERTURE_ERROR_CODES)[number];

export interface OvertureRegionDto {
  code: RegionCode;
  status: OvertureRegionStatus;
  /** Overture release now in the database, null before the first import. */
  release: string | null;
  count: number;
  importedAt: string | null;
  errorCode: OvertureErrorCode | null;
}

/** GET /api/admin/overture */
export interface OvertureStatusDto {
  /** Only the regions the admin picked. */
  regions: OvertureRegionDto[];
  /** Newest data release found on GitHub, null when unknown (not checked yet, or unreachable). */
  latestRelease: string | null;
  checkedAt: string | null;
}

/** PUT /api/admin/overture/regions: the full set of picked regions (empty turns it off). */
export const overtureRegionsRequest = z.strictObject({
  regions: z
    .array(regionCode)
    .max(REGION_CODES.length)
    .refine((a) => new Set(a).size === a.length),
});
export type OvertureRegionsRequest = z.input<typeof overtureRegionsRequest>;
