import { keepPreviousData, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type {
  CitiesResponse,
  PhotoDto,
  PlaceDto,
  PlaceInput,
  PlaceListQuery,
  PlaceListResponse,
  PlaceStatusRequest,
  SimilarPlacesResponse,
  TrashResponse,
} from '@shared/places';
import { apiFetch, apiSend, apiUpload } from './api';

export const PLACES_KEY = ['places'] as const;
export const placeKey = (id: string) => ['places', 'detail', id] as const;

/** Query string without empty values, in a stable order (also used as part of the query key). */
export function listParams(query: PlaceListQuery): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue;
    params.set(key, String(value));
  }
  params.sort();
  return params.toString();
}

export const placesApi = {
  list: (query: PlaceListQuery) => apiFetch<PlaceListResponse>(`/api/places?${listParams(query)}`),
  get: (id: string) => apiFetch<PlaceDto>(`/api/places/${encodeURIComponent(id)}`),
  create: (input: PlaceInput) => apiSend<PlaceDto>('POST', '/api/places', input),
  update: (id: string, input: PlaceInput) => apiSend<PlaceDto>('PUT', `/api/places/${encodeURIComponent(id)}`, input),
  setStatus: (id: string, body: PlaceStatusRequest) =>
    apiSend<PlaceDto>('PATCH', `/api/places/${encodeURIComponent(id)}/status`, body),
  remove: (id: string) => apiSend<void>('DELETE', `/api/places/${encodeURIComponent(id)}`),
  restore: (id: string) => apiSend<PlaceDto>('POST', `/api/places/${encodeURIComponent(id)}/restore`),
  removeForever: (id: string) => apiSend<void>('DELETE', `/api/places/${encodeURIComponent(id)}/permanent`),
  emptyTrash: () => apiSend<void>('DELETE', '/api/places/trash'),
  trash: () => apiFetch<TrashResponse>('/api/places/trash'),
  cities: () => apiFetch<CitiesResponse>('/api/places/cities'),
  similar: (name: string, city: string | null, excludeId?: string | undefined) => {
    const params = new URLSearchParams({ name });
    if (city) params.set('city', city);
    if (excludeId) params.set('excludeId', excludeId);
    return apiFetch<SimilarPlacesResponse>(`/api/places/similar?${params.toString()}`);
  },
  uploadPhoto: (id: string, file: Blob) => apiUpload<PhotoDto>(`/api/places/${encodeURIComponent(id)}/photos`, file),
  removePhoto: (id: string, photoId: string) =>
    apiSend<void>('DELETE', `/api/places/${encodeURIComponent(id)}/photos/${encodeURIComponent(photoId)}`),
  reorderPhotos: (id: string, ids: string[]) =>
    apiSend<void>('PUT', `/api/places/${encodeURIComponent(id)}/photos/order`, { ids }),
};

export function usePlaces(query: PlaceListQuery) {
  return useQuery({
    queryKey: [...PLACES_KEY, 'list', listParams(query)],
    queryFn: () => placesApi.list(query),
    placeholderData: keepPreviousData,
  });
}

export function usePlace(id: string | undefined) {
  return useQuery({
    queryKey: placeKey(id ?? ''),
    queryFn: () => placesApi.get(id!),
    enabled: Boolean(id),
  });
}

/** After any write: lists, counts, cities, trash and categories' counts may have changed. */
export async function invalidatePlaces(qc: QueryClient, place?: PlaceDto) {
  if (place) qc.setQueryData(placeKey(place.id), place);
  await Promise.all([
    qc.invalidateQueries({ queryKey: PLACES_KEY }),
    qc.invalidateQueries({ queryKey: ['categories'] }),
    qc.invalidateQueries({ queryKey: ['profile'] }),
  ]);
}

/** The quick "spunta" from a list or the detail page. */
export function useSetStatus() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: PlaceStatusRequest }) => placesApi.setStatus(id, body),
    onSuccess: (place) => invalidatePlaces(qc, place),
  });
}

/** Google Maps search link: coordinates when known, otherwise name + address + city. No key, no SDK. */
export function googleMapsUrl(place: Pick<PlaceDto, 'name' | 'address' | 'city' | 'coords'>): string {
  const query = place.coords
    ? `${place.coords.lat},${place.coords.lng}`
    : [place.name, place.address, place.city].filter(Boolean).join(', ');
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}
