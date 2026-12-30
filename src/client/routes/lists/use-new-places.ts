import { skipToken, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import type { ListPlacesResponse } from '@shared/lists';
import { listPlacesKey, listsApi, listsIndexKey } from '@/lib/lists';

/** Outside LISTS_KEY: invalidating a list must not forget what was new when it was opened. */
const freshKey = (id: string) => ['list-fresh', id] as const;

/**
 * The places that were new when the list was opened. The server is told once that they have been seen (the dot goes),
 * and the "new" badges stay until the user leaves the list: going to a place and back keeps them.
 */
export function useNewPlaces(id: string, data: ListPlacesResponse | undefined, loaded: boolean): Set<string> {
  const qc = useQueryClient();
  const { data: fresh } = useQuery<string[]>({ queryKey: freshKey(id), queryFn: skipToken, gcTime: Infinity });

  // Only after the list has been read, or the server would forget what was new before saying it.
  useEffect(() => {
    if (!loaded || !data || qc.getQueryData(freshKey(id))) return;
    qc.setQueryData(
      freshKey(id),
      data.items.filter((p) => p.isNew).map((p) => p.id),
    );
    listsApi.seen(id).then(
      () => qc.invalidateQueries({ queryKey: listsIndexKey }),
      // Not said: the badges and the dot come back next time, which is right.
      () => undefined,
    );
  }, [loaded, data, id, qc]);

  useLeaveList(id);

  return new Set(fresh);
}

/**
 * For every page of a list: leaving them all forgets what was new, so that the next visit asks again. Going from one
 * of its pages to another keeps it.
 */
export function useLeaveList(id: string) {
  const qc = useQueryClient();
  useEffect(
    () => () => {
      const path = window.location.pathname;
      if (path === `/liste/${id}` || path.startsWith(`/liste/${id}/`)) return;
      qc.removeQueries({ queryKey: freshKey(id) });
      qc.setQueryData<ListPlacesResponse>(
        listPlacesKey(id),
        (d) => d && { ...d, items: d.items.map((p) => ({ ...p, isNew: false })) },
      );
    },
    [id, qc],
  );
}
