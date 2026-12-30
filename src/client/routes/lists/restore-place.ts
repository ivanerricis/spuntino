import type { QueryClient } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import { toast } from 'sonner';
import { errorText, handleAuthError } from '@/lib/auth';
import { invalidateLists, listsApi } from '@/lib/lists';

/** "Annulla" after taking a place out of a list: it runs from a toast, after the page of the place is gone. */
export function restoreListPlace(qc: QueryClient, t: TFunction, listId: string, placeId: string, name: string): void {
  listsApi.restorePlace(listId, placeId).then(
    async () => {
      await invalidateLists(qc);
      toast.success(t('lists.place.restored', { name }));
    },
    (err: unknown) => {
      if (handleAuthError(qc, err)) return;
      toast.error(t('lists.place.restoreFailed'), {
        description: errorText(t, err),
        duration: 10_000,
        action: { label: t('common.retry'), onClick: () => restoreListPlace(qc, t, listId, placeId, name) },
      });
    },
  );
}
