import type { QueryClient } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import { toast } from 'sonner';
import { errorText, handleAuthError } from './auth';
import { invalidatePlaces, placesApi } from './places';

/**
 * "Annulla" after moving a place to the trash. It runs from a toast, often after the page that deleted the place
 * is gone, so it takes what it needs as arguments and offers to try again by itself.
 */
export function undoRemove(qc: QueryClient, t: TFunction, placeId: string): void {
  placesApi.restore(placeId).then(
    (place) => invalidatePlaces(qc, place),
    (err: unknown) => {
      if (handleAuthError(qc, err)) return;
      toast.error(t('trash.undoFailed'), {
        description: errorText(t, err),
        duration: 10_000,
        action: { label: t('common.retry'), onClick: () => undoRemove(qc, t, placeId) },
      });
    },
  );
}
