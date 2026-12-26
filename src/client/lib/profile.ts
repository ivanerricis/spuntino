import { useQuery } from '@tanstack/react-query';
import type {
  AvatarRequest,
  GeocodeResponse,
  ReverseGeocodeResponse,
  MapConfig,
  ProfileDto,
  ProfileRequest,
} from '@shared/profile';
import type { StoredPreferences } from '@shared/preferences';
import type { Nearby } from './nearby';
import { apiFetch, apiSend, apiUpload } from './api';

export const PROFILE_KEY = ['profile'] as const;

export const profileApi = {
  get: () => apiFetch<ProfileDto>('/api/profile'),
  update: (body: ProfileRequest) => apiSend<ProfileDto>('PUT', '/api/profile', body),
  savePreferences: (body: StoredPreferences) => apiSend<void>('PUT', '/api/profile/preferences', body),
  setAvatar: (body: AvatarRequest) => apiSend<ProfileDto>('PUT', '/api/profile/avatar', body),
  uploadPhoto: (file: Blob) => apiUpload<ProfileDto>('/api/profile/avatar/photo', file),
  removePhoto: () => apiSend<ProfileDto>('DELETE', '/api/profile/avatar/photo'),
  uploadRatingImage: (file: Blob) => apiUpload<ProfileDto>('/api/profile/rating-image', file),
  removeRatingImage: () => apiSend<ProfileDto>('DELETE', '/api/profile/rating-image'),
};

export function useProfile() {
  return useQuery({ queryKey: PROFILE_KEY, queryFn: profileApi.get });
}

const nearQuery = (near?: Nearby) => (near ? `&lat=${near.lat}&lng=${near.lng}` : '');

export const mapApi = {
  config: () => apiFetch<MapConfig>('/api/map/config'),
  geocode: (q: string, near?: Nearby, signal?: AbortSignal) =>
    apiFetch<GeocodeResponse>(`/api/geocode?q=${encodeURIComponent(q)}${nearQuery(near)}`, signal ? { signal } : {}),
  suggest: (q: string, near?: Nearby, signal?: AbortSignal) =>
    apiFetch<GeocodeResponse>(
      `/api/geocode/suggest?q=${encodeURIComponent(q)}${nearQuery(near)}`,
      signal ? { signal } : {},
    ),
  details: (osm: string, signal?: AbortSignal) =>
    apiFetch<ReverseGeocodeResponse>(`/api/geocode/details?osm=${encodeURIComponent(osm)}`, signal ? { signal } : {}),
  reverse: (lat: number, lng: number) => apiFetch<ReverseGeocodeResponse>(`/api/geocode/reverse?lat=${lat}&lng=${lng}`),
};

export function useMapConfig() {
  return useQuery({ queryKey: ['map-config'], queryFn: mapApi.config, staleTime: 10 * 60_000 });
}
