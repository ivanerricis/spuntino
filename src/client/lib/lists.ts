import { useQuery, type QueryClient } from '@tanstack/react-query';
import type {
  ListAddOwnResponse,
  ListCreateInput,
  ListDetail,
  ListInviteResponse,
  ListJoinResponse,
  ListLinkPreview,
  ListLinkResponse,
  ListOwnPlacesResponse,
  ListPlaceDetail,
  ListPlaceInput,
  ListPlacesResponse,
  ListSaveResponse,
  ListsResponse,
  ListVisitInput,
  ListVisitResponse,
} from '@shared/lists';
import { ApiRequestError, apiFetch, apiSend } from './api';
import { useReadOnly } from './offline';

/** Everything about shared lists. Signing out removes every query, so none of it survives. */
export const LISTS_KEY = ['lists'] as const;
export const listsIndexKey = ['lists', 'index'] as const;
export const listKey = (id: string) => ['lists', id] as const;
export const listDetailKey = (id: string) => ['lists', id, 'detail'] as const;
export const listPlacesKey = (id: string) => ['lists', id, 'places'] as const;
export const listPlaceKey = (id: string, placeId: string) => ['lists', id, 'place', placeId] as const;
/**
 * Outside LISTS_KEY on purpose: reading the link is a POST that creates one when there is none, so it must not run
 * again because something else in the list changed.
 */
export const listLinkKey = (id: string, expiresAt: string | null) => ['list-link', id, expiresAt] as const;

const enc = encodeURIComponent;
const at = (id: string) => `/api/lists/${enc(id)}` as const;
const placeAt = (id: string, placeId: string) => `${at(id)}/places/${enc(placeId)}` as const;

export const listsApi = {
  index: () => apiFetch<ListsResponse>('/api/lists'),
  create: (body: ListCreateInput) => apiSend<ListDetail>('POST', '/api/lists', body),
  detail: (id: string) => apiFetch<ListDetail>(at(id)),
  rename: (id: string, name: string) => apiSend<ListDetail>('PATCH', at(id), { name }),
  remove: (id: string) => apiSend<void>('DELETE', at(id)),
  seen: (id: string) => apiSend<void>('POST', `${at(id)}/seen`),
  sharing: (id: string, shareOpinions: boolean) => apiSend<void>('PUT', `${at(id)}/sharing`, { shareOpinions }),
  leave: (id: string) => apiSend<void>('POST', `${at(id)}/leave`),
  removeMember: (id: string, userId: string) => apiSend<void>('DELETE', `${at(id)}/members/${enc(userId)}`),

  invite: (id: string, username: string) => apiSend<ListInviteResponse>('POST', `${at(id)}/invites`, { username }),
  cancelInvite: (id: string, inviteId: string) => apiSend<void>('DELETE', `${at(id)}/invites/${enc(inviteId)}`),
  accept: (inviteId: string, shareOpinions: boolean) =>
    apiSend<ListJoinResponse>('POST', `/api/lists/invites/${enc(inviteId)}/accept`, { shareOpinions }),
  refuse: (inviteId: string) => apiSend<void>('POST', `/api/lists/invites/${enc(inviteId)}/refuse`),
  link: (id: string) => apiSend<ListLinkResponse>('POST', `${at(id)}/link`),
  disableLink: (id: string) => apiSend<void>('DELETE', `${at(id)}/link`),
  // The token goes in the body, never in an address.
  preview: (token: string) => apiSend<ListLinkPreview>('POST', '/api/lists/link/preview', { token }),
  join: (token: string, shareOpinions: boolean) =>
    apiSend<ListJoinResponse>('POST', '/api/lists/link/join', { token, shareOpinions }),

  places: (id: string) => apiFetch<ListPlacesResponse>(`${at(id)}/places`),
  place: (id: string, placeId: string) => apiFetch<ListPlaceDetail>(placeAt(id, placeId)),
  addPlace: (id: string, body: ListPlaceInput) => apiSend<ListPlaceDetail>('POST', `${at(id)}/places`, body),
  updatePlace: (id: string, placeId: string, body: ListPlaceInput) =>
    apiSend<ListPlaceDetail>('PUT', placeAt(id, placeId), body),
  removePlace: (id: string, placeId: string) => apiSend<void>('DELETE', placeAt(id, placeId)),
  restorePlace: (id: string, placeId: string) => apiSend<ListPlaceDetail>('POST', `${placeAt(id, placeId)}/restore`),
  ownPlaces: (id: string) => apiFetch<ListOwnPlacesResponse>(`${at(id)}/own-places`),
  addOwn: (id: string, placeIds: string[]) =>
    apiSend<ListAddOwnResponse>('POST', `${at(id)}/places/from-own`, { placeIds }),
  save: (id: string, placeId: string, categoryId?: string) =>
    apiSend<ListSaveResponse>('POST', `${placeAt(id, placeId)}/save`, categoryId ? { categoryId } : {}),
  visit: (id: string, placeId: string, body: ListVisitInput) =>
    apiSend<ListVisitResponse>('POST', `${placeAt(id, placeId)}/visit`, body),
  linkPlace: (id: string, placeId: string, ownId: string) =>
    apiSend<ListPlaceDetail>('PUT', `${placeAt(id, placeId)}/link`, { placeId: ownId }),
};

/** My lists and the invites for me. Not asked while the app shows the copy on the device. */
export function useLists() {
  const readOnly = useReadOnly();
  return useQuery({ queryKey: listsIndexKey, queryFn: listsApi.index, enabled: !readOnly, staleTime: 60_000 });
}

/** Something to look at: an invite, or places added by others. */
export function useListNews(): boolean {
  const { data } = useLists();
  // This runs in the navigation of every page: an unexpected answer must not take the whole app down.
  return Boolean(data?.invites?.length || data?.lists?.some((l) => l.newCount > 0));
}

export const invalidateLists = (qc: QueryClient) => qc.invalidateQueries({ queryKey: LISTS_KEY });

/** A list, or a place of it, that is not there any more (or never was for me): the answer is the same. */
export const isGone = (error: unknown) => error instanceof ApiRequestError && error.status === 404;
