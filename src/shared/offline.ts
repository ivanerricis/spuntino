import { z } from 'zod';
import type { ListMember, ListPlaceBase } from './lists';
import type { PlaceDto } from './places';

/** How many places one GET /api/places/offline/details may ask for. */
export const OFFLINE_DETAILS_MAX = 50;

/** How many lists one GET /api/lists/offline/details may ask for. */
export const OFFLINE_LISTS_MAX = 20;

const ids = (max: number) =>
  z.strictObject({
    ids: z
      .string()
      .transform((v) => v.split(','))
      .pipe(z.array(z.uuid()).min(1).max(max)),
  });

/** GET /api/places/offline/details?ids=a,b */
export const offlineDetailsQuery = ids(OFFLINE_DETAILS_MAX);
/** GET /api/lists/offline/details?ids=a,b */
export const offlineListsQuery = ids(OFFLINE_LISTS_MAX);

/**
 * GET /api/places/offline: every place of the user outside the trash. The device compares the versions with its
 * copy and asks only for the places that differ; the ones no longer here are gone.
 */
export interface OfflineIndexResponse {
  /** Whose places these are: the session may have changed in another tab. */
  userId: string;
  items: { id: string; version: string }[];
}

/** Without the receipts, which are never kept on the device. A place deleted meanwhile is left out. */
export interface OfflineDetailsResponse {
  items: { version: string; place: PlaceDto }[];
}

/**
 * A place of a list as the device keeps it: only the common data, and which of the caller's places it is. Nothing of
 * what others think, not even whether anybody has tried it: the caller's own opinion comes from their places, which
 * the device has already.
 */
export type OfflineListPlace = Omit<ListPlaceBase, 'isNew' | 'tried'>;

export interface OfflineList {
  id: string;
  name: string;
  isOwner: boolean;
  /** The caller's own switch. */
  shareOpinions: boolean;
  /** Without photos: those with one show as initials. */
  members: ListMember[];
  /** Newest first. */
  places: OfflineListPlace[];
}

/** GET /api/lists/offline: the lists the caller is in. As for the places, only those that differ are asked for. */
export interface OfflineListsIndexResponse {
  userId: string;
  items: { id: string; version: string }[];
}

/** A list the caller is not in is left out, as one that does not exist. */
export interface OfflineListsDetailsResponse {
  items: { version: string; list: OfflineList }[];
}
