import { z } from 'zod';
import type { PlaceDto } from './places';

/** How many places one GET /api/places/offline/details may ask for. */
export const OFFLINE_DETAILS_MAX = 50;

/** GET /api/places/offline/details?ids=a,b */
export const offlineDetailsQuery = z.strictObject({
  ids: z
    .string()
    .transform((v) => v.split(','))
    .pipe(z.array(z.uuid()).min(1).max(OFFLINE_DETAILS_MAX)),
});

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
