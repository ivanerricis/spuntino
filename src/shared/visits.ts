/**
 * Visit contracts shared by client and server. Only `zod` here.
 * A place can be visited many times: each visit has its own rating (0.5-5 in half stars), day, review,
 * photos (up to VISIT_PHOTOS_MAX), optional amount spent with its currency and an optional receipt photo.
 * The place shows the average of its visits, rounded to the half star (docs/schema-db.md).
 */
import { z } from 'zod';
import type { PhotoDto } from './places';

export const REVIEW_MAX = 5000;
export const VISIT_PHOTOS_MAX = 10;
export const RATING_MIN = 0.5;
export const RATING_MAX = 5;
export const DEFAULT_CURRENCY = 'EUR';
/** Largest amount accepted for one visit (in the visit's currency). */
export const SPENT_MAX = 1_000_000;

/** API ratings are numbers 0.5-5 in steps of 0.5; the database keeps half stars 1-10. */
export const toHalves = (rating: number): number => Math.round(rating * 2);
export const fromHalves = (halves: number): number => halves / 2;
/** Average of visit ratings (half stars) rounded to the nearest half star; halves up (7.5 → 8). */
export function averageHalves(halves: readonly number[]): number | null {
  if (!halves.length) return null;
  return Math.round(halves.reduce((a, b) => a + b, 0) / halves.length);
}

export const ratingSchema = z
  .number('places.errors.rating_required')
  .min(RATING_MIN, 'places.errors.rating_required')
  .max(RATING_MAX, 'places.errors.rating_required')
  .refine((v) => Number.isInteger(v * 2), 'places.errors.rating_required');

/** ISO date (YYYY-MM-DD), a real calendar day, not after tomorrow (time zones). */
export const visitedOnSchema = z.iso
  .date('places.errors.date_invalid')
  // PostgreSQL has no year 0.
  .refine((v) => !v.startsWith('0000'), 'places.errors.date_invalid')
  .refine((v) => {
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    return v <= tomorrow;
  }, 'places.errors.date_future');

/** Free text that keeps line breaks (only trimmed); empty → null. Used for reviews and place notes. */
export function longText(max: number, tooLong: string) {
  return z
    .string()
    .transform((v) => v.normalize('NFC').replace(/\r\n?/g, '\n').trim())
    .pipe(z.string().max(max, tooLong))
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional()
    .transform((v) => v ?? null);
}

/** ISO 4217 code; the client offers Intl.supportedValuesOf('currency'). */
export const currencySchema = z.string().regex(/^[A-Z]{3}$/, 'places.errors.currency_invalid');

const spentSchema = z
  .number('places.errors.spent_invalid')
  .min(0, 'places.errors.spent_invalid')
  .max(SPENT_MAX, 'places.errors.spent_invalid')
  .refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6, 'places.errors.spent_invalid');

/** POST /api/places/:id/visits, PUT /api/visits/:id, and `firstVisit` when a place is created as visited. */
export const visitInput = z
  .strictObject({
    rating: ratingSchema,
    visitedOn: visitedOnSchema
      .nullable()
      .optional()
      .transform((v) => v ?? null),
    review: longText(REVIEW_MAX, 'places.errors.review_too_long'),
    spent: spentSchema
      .nullable()
      .optional()
      .transform((v) => v ?? null),
    currency: currencySchema
      .nullable()
      .optional()
      .transform((v) => v ?? null),
  })
  // The currency goes with the amount: EUR when an amount is given without one, nothing without an amount.
  .transform((v) => ({ ...v, currency: v.spent === null ? null : (v.currency ?? DEFAULT_CURRENCY) }));

export type VisitInput = z.input<typeof visitInput>;
export type VisitData = z.output<typeof visitInput>;

/** Amount in cents for the database, and back. */
export const toCents = (amount: number): number => Math.round(amount * 100);
export const fromCents = (cents: number): number => cents / 100;

// ─── Responses ──────────────────────────────────────────────────────────────
export interface ReceiptDto {
  width: number;
  height: number;
  /** GET /api/visits/:id/receipt (private, same-origin cookie auth) and ?size=thumb. */
  url: string;
  thumbUrl: string;
}

export interface VisitDto {
  id: string;
  placeId: string;
  visitedOn: string | null;
  /** 0.5-5 in steps of 0.5. */
  rating: number;
  review: string | null;
  spent: number | null;
  currency: string | null;
  photos: PhotoDto[];
  receipt: ReceiptDto | null;
  createdAt: string;
  updatedAt: string;
}

/** Average spent per currency over the visits that recorded an amount. */
export interface SpendingDto {
  currency: string;
  average: number;
  count: number;
}

/** PUT /api/visits/:id/photos/order */
export const visitPhotoOrderRequest = z.strictObject({ ids: z.array(z.uuid()).min(1).max(VISIT_PHOTOS_MAX) });
export type VisitPhotoOrderRequest = z.input<typeof visitPhotoOrderRequest>;
