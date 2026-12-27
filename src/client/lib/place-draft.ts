import type { PlaceDto, PlaceStatus } from '@shared/places';
import { DEFAULT_CURRENCY } from '@shared/visits';
import { parseAmount } from '@/lib/format';
import type { SharedPlace } from '@/lib/shared-place';

/** What the place form holds while it is being filled in. */
export interface Draft {
  name: string;
  categoryId: string;
  status: PlaceStatus;
  notes: string;
  /** First visit (only when creating a place that is already visited). */
  rating: number | null;
  visitedOn: string;
  review: string;
  spent: string;
  currency: string;
  address: string;
  city: string;
  mapUrl: string;
  phone: string;
  website: string;
  coords: { lat: number; lng: number } | null;
  tags: string[];
}

/** The form filled in with what another app shared. The city is not guessed: it is rarely the user's own. */
export const withShared = (draft: Draft, shared: SharedPlace | null): Draft =>
  shared ? { ...draft, ...shared, city: '' } : draft;

export function draftFrom(place: PlaceDto | undefined, homeCity: string | null): Draft {
  return {
    name: place?.name ?? '',
    categoryId: place?.categoryId ?? '',
    status: place?.status ?? 'to_visit',
    notes: place?.notes ?? '',
    rating: null,
    visitedOn: '',
    review: '',
    spent: '',
    currency: DEFAULT_CURRENCY,
    address: place?.address ?? '',
    city: place?.city ?? homeCity ?? '',
    mapUrl: place?.mapUrl ?? '',
    phone: place?.phone ?? '',
    website: place?.website ?? '',
    coords: place?.coords ?? null,
    tags: place?.tags ?? [],
  };
}

/** The place's own fields, as sent to the API. */
export function placeFields(d: Draft) {
  return {
    name: d.name,
    categoryId: d.categoryId,
    notes: d.notes,
    address: d.address,
    city: d.city,
    mapUrl: d.mapUrl,
    phone: d.phone,
    website: d.website,
    coords: d.coords,
    tags: d.tags,
  };
}

/** The request body to create a place (also validated on the client with the same contract). */
export function toCreateInput(d: Draft) {
  if (d.status === 'to_visit') return { ...placeFields(d), status: 'to_visit' as const };
  const spent = d.spent.trim() === '' ? null : (parseAmount(d.spent) ?? Number.NaN);
  return {
    ...placeFields(d),
    status: 'visited' as const,
    firstVisit: {
      rating: d.rating ?? Number.NaN,
      visitedOn: d.visitedOn || null,
      review: d.review,
      spent,
      currency: spent === null ? null : d.currency,
    },
  };
}

/** Order used to focus the first invalid field. */
export const FIELD_ORDER = [
  'name',
  'categoryId',
  'rating',
  'visitedOn',
  'review',
  'spent',
  'currency',
  'notes',
  'address',
  'city',
  'mapUrl',
  'phone',
  'website',
];

/** Errors about the first visit come as "firstVisit.rating": the form knows them by their plain name. */
export const plainFields = (fields: Record<string, string>) =>
  Object.fromEntries(Object.entries(fields).map(([k, v]) => [k.replace(/^firstVisit\./, ''), v]));

export type SetDraft = <K extends keyof Draft>(key: K, value: Draft[K]) => void;
