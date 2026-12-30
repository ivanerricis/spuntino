import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type {
  CitiesResponse,
  PhotoDto,
  PlaceCreateInput,
  PlaceDto,
  PlaceImportCheckInput,
  PlaceImportCheckResponse,
  PlaceImportInput,
  PlaceImportResponse,
  PlaceListQuery,
  PlaceListResponse,
  PlaceMapQuery,
  PlaceMapResponse,
  PlacePickQuery,
  PlacePickResponse,
  PlaceUpdateInput,
  SimilarPlacesResponse,
  TagsResponse,
  TopPlacesResponse,
  TrashResponse,
} from '@shared/places';
import type { ReceiptDto, VisitDto, VisitInput } from '@shared/visits';
import { distinctWords, listPlaces, topPlaces } from '@shared/local-places';
import { FROM_COPY, OFFLINE_KEY, placesIn, withCopy } from './offline';
import { ACHIEVEMENTS_KEY } from './achievements';
import { ApiRequestError, apiFetch, apiSend, apiUpload } from './api';
import { LISTS_KEY } from './lists';
import { errorText } from './auth';
import type { TFunction } from 'i18next';
import type { MapsApp } from './preferences';

export const PLACES_KEY = ['places'] as const;
export const placeKey = (id: string) => ['places', 'detail', id] as const;

/** What POST/PUT of a visit answer: the place in its new state, and the visit that was saved. */
export interface VisitMutationResponse {
  place: PlaceDto;
  visit: VisitDto;
}

/** Same URL after a replaced image: a version in the query keeps the browser from showing the old one. */
export const versioned = (url: string, version: string) =>
  `${url}${url.includes('?') ? '&' : '?'}v=${encodeURIComponent(version)}`;

/** Query string without empty values, in a stable order (also used as part of the query key). */
export function listParams(query: PlaceListQuery | PlacePickQuery): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue;
    params.set(key, String(value));
  }
  params.sort();
  return params.toString();
}

const enc = encodeURIComponent;

export const placesApi = {
  list: (query: PlaceListQuery) =>
    withCopy(
      (init) => apiFetch<PlaceListResponse>(`/api/places?${listParams(query)}`, init),
      (copy) => listPlaces(placesIn(copy), copy.categories.categories, query),
    ),
  map: (query: PlaceMapQuery) => apiFetch<PlaceMapResponse>(`/api/places/map?${listParams(query)}`),
  pick: (query: PlacePickQuery) => apiFetch<PlacePickResponse>(`/api/places/pick?${listParams(query)}`),
  get: (id: string) =>
    withCopy(
      (init) => apiFetch<PlaceDto>(`/api/places/${enc(id)}`, init),
      (copy) => placesIn(copy).find((p) => p.id === id),
    ),
  create: (input: PlaceCreateInput) => apiSend<PlaceDto>('POST', '/api/places', input),
  importCheck: (input: PlaceImportCheckInput) =>
    apiSend<PlaceImportCheckResponse>('POST', '/api/places/import/check', input),
  import: (input: PlaceImportInput) => apiSend<PlaceImportResponse>('POST', '/api/places/import', input),
  update: (id: string, input: PlaceUpdateInput) => apiSend<PlaceDto>('PUT', `/api/places/${enc(id)}`, input),
  top: () =>
    withCopy(
      (init) => apiFetch<TopPlacesResponse>('/api/places/top', init),
      (copy) => ({ items: topPlaces(placesIn(copy)) }),
    ),
  remove: (id: string) => apiSend<void>('DELETE', `/api/places/${enc(id)}`),
  restore: (id: string) => apiSend<PlaceDto>('POST', `/api/places/${enc(id)}/restore`),
  removeForever: (id: string) => apiSend<void>('DELETE', `/api/places/${enc(id)}/permanent`),
  emptyTrash: () => apiSend<void>('DELETE', '/api/places/trash'),
  trash: () => apiFetch<TrashResponse>('/api/places/trash'),
  cities: () =>
    withCopy(
      (init) => apiFetch<CitiesResponse>('/api/places/cities', init),
      (copy) => ({ cities: distinctWords(placesIn(copy).map((p) => p.city)) }),
    ),
  tags: () =>
    withCopy(
      (init) => apiFetch<TagsResponse>('/api/places/tags', init),
      (copy) => ({ tags: distinctWords(placesIn(copy).flatMap((p) => p.tags)) }),
    ),
  similar: (name: string, city: string | null, excludeId?: string | undefined) => {
    const params = new URLSearchParams({ name });
    if (city) params.set('city', city);
    if (excludeId) params.set('excludeId', excludeId);
    return apiFetch<SimilarPlacesResponse>(`/api/places/similar?${params.toString()}`);
  },
  // Photos of the place itself (added while it is still to visit).
  uploadPhoto: (id: string, file: Blob) => apiUpload<PhotoDto>(`/api/places/${enc(id)}/photos`, file),
  removePhoto: (id: string, photoId: string) =>
    apiSend<void>('DELETE', `/api/places/${enc(id)}/photos/${enc(photoId)}`),
  reorderPhotos: (id: string, ids: string[]) => apiSend<void>('PUT', `/api/places/${enc(id)}/photos/order`, { ids }),
  // Visits.
  addVisit: (placeId: string, input: VisitInput) =>
    apiSend<VisitMutationResponse>('POST', `/api/places/${enc(placeId)}/visits`, input),
  updateVisit: (id: string, input: VisitInput) =>
    apiSend<VisitMutationResponse>('PUT', `/api/visits/${enc(id)}`, input),
  removeVisit: (id: string) => apiSend<PlaceDto>('DELETE', `/api/visits/${enc(id)}`),
  /** Back to "to visit": every visit of the place is deleted. */
  clearVisits: (placeId: string) => apiSend<PlaceDto>('DELETE', `/api/places/${enc(placeId)}/visits`),
  uploadVisitPhoto: (visitId: string, file: Blob) => apiUpload<PhotoDto>(`/api/visits/${enc(visitId)}/photos`, file),
  reorderVisitPhotos: (visitId: string, ids: string[]) =>
    apiSend<{ photos: PhotoDto[] }>('PUT', `/api/visits/${enc(visitId)}/photos/order`, { ids }),
  removeVisitPhoto: (photoId: string) => apiSend<void>('DELETE', `/api/photos/${enc(photoId)}`),
  uploadReceipt: (visitId: string, file: Blob) =>
    apiUpload<ReceiptDto>(`/api/visits/${enc(visitId)}/receipt`, file, 'PUT'),
  removeReceipt: (visitId: string) => apiSend<void>('DELETE', `/api/visits/${enc(visitId)}/receipt`),
};

export function usePlace(id: string | undefined) {
  return useQuery({
    queryKey: placeKey(id ?? ''),
    queryFn: () => placesApi.get(id!),
    enabled: Boolean(id),
    ...FROM_COPY,
  });
}

/** "I tuoi top 3": places visited at least twice. */
export function useTopPlaces() {
  return useQuery({ queryKey: [...PLACES_KEY, 'top'], queryFn: placesApi.top, staleTime: 60_000, ...FROM_COPY });
}

/**
 * Called by the sheets too, so the cities load with the page: an answer arriving while a sheet slides in
 * re-rendered it. Changes to places invalidate it (PLACES_KEY), so a long staleTime is safe.
 */
export function useCities(): string[] {
  const cities = useQuery({
    queryKey: [...PLACES_KEY, 'cities'],
    queryFn: placesApi.cities,
    staleTime: 5 * 60_000,
    ...FROM_COPY,
  });
  return cities.data?.cities ?? [];
}

/** The user's tags, those on their places; kept like the cities. */
export function useTags(): { tags: string[]; loaded: boolean } {
  const tags = useQuery({
    queryKey: [...PLACES_KEY, 'tags'],
    queryFn: placesApi.tags,
    staleTime: 5 * 60_000,
    ...FROM_COPY,
  });
  return { tags: tags.data?.tags ?? [], loaded: tags.isSuccess };
}

/** After any write: lists, top, counts, cities, trash and categories' counts may have changed. */
export async function invalidatePlaces(qc: QueryClient, place?: PlaceDto) {
  if (place) qc.setQueryData(placeKey(place.id), place);
  // Not awaited: a save never waits for the badges.
  void qc.invalidateQueries({ queryKey: ACHIEVEMENTS_KEY });
  void qc.invalidateQueries({ queryKey: OFFLINE_KEY });
  // Ratings, "tried" and which rows are mine all come from my own places.
  void qc.invalidateQueries({ queryKey: LISTS_KEY });
  await Promise.all([
    qc.invalidateQueries({ queryKey: PLACES_KEY }),
    qc.invalidateQueries({ queryKey: ['categories'] }),
    qc.invalidateQueries({ queryKey: ['profile'] }),
  ]);
}

/** The quick "spunta" from a list, and "Aggiungi visita" in the detail page. */
export function useAddVisit() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ placeId, input }: { placeId: string; input: VisitInput }) => placesApi.addVisit(placeId, input),
    onSuccess: (res) => invalidatePlaces(qc, res.place),
  });
}

export function useUpdateVisit() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: VisitInput }) => placesApi.updateVisit(id, input),
    onSuccess: (res) => invalidatePlaces(qc, res.place),
  });
}

export function useDeleteVisit() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => placesApi.removeVisit(id),
    onSuccess: (place) => invalidatePlaces(qc, place),
  });
}

/** "Non ci sono ancora stato": deletes every visit of the place. */
export function useClearVisits() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (placeId: string) => placesApi.clearVisits(placeId),
    onSuccess: (place) => invalidatePlaces(qc, place),
  });
}

/** Uploads files one by one (a failure does not stop the others); returns the errors. */
export async function uploadAll(files: readonly Blob[], upload: (file: Blob) => Promise<unknown>): Promise<unknown[]> {
  const errors: unknown[] = [];
  for (const file of files) {
    try {
      await upload(file);
    } catch (err) {
      errors.push(err);
    }
  }
  return errors;
}

/** The reason to add to "some photos were not uploaded", when trying again cannot help: no space left. */
export const uploadReason = (t: TFunction, errors: readonly unknown[]) => {
  const full = errors.find((e) => e instanceof ApiRequestError && e.code === 'storage_limit');
  return full ? { description: errorText(t, full) } : undefined;
};

/** Google Maps search link: coordinates when known, otherwise name + address + city. No key, no SDK. */
export function googleMapsUrl(place: Pick<PlaceDto, 'name' | 'address' | 'city' | 'coords'>): string {
  const query = place.coords
    ? `${place.coords.lat},${place.coords.lng}`
    : [place.name, place.address, place.city].filter(Boolean).join(', ');
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

/**
 * Link that opens the place in the user's maps app (device preference). Plain https links, no SDK and no key:
 * on phones with the app installed they open the app, otherwise its website.
 */
export function mapsUrl(place: Pick<PlaceDto, 'name' | 'address' | 'city' | 'coords'>, app: MapsApp): string {
  const text = [place.name, place.address, place.city].filter(Boolean).join(', ');
  const c = place.coords;
  switch (app) {
    case 'apple':
      return c
        ? `https://maps.apple.com/?ll=${c.lat},${c.lng}&q=${enc(place.name)}`
        : `https://maps.apple.com/?q=${enc(text)}`;
    case 'osm':
      return c
        ? `https://www.openstreetmap.org/?mlat=${c.lat}&mlon=${c.lng}#map=18/${c.lat}/${c.lng}`
        : `https://www.openstreetmap.org/search?query=${enc(text)}`;
    case 'waze':
      return c
        ? `https://waze.com/ul?ll=${c.lat},${c.lng}&navigate=yes`
        : `https://waze.com/ul?q=${enc(text)}&navigate=yes`;
    default:
      return googleMapsUrl(place);
  }
}
