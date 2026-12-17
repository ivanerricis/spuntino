import { ArrowsClockwise } from '@phosphor-icons/react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { VersionInfo } from '@shared/api-types';
import { Button } from '@/components/ui/button';
import { apiFetch } from '@/lib/api';

const PROBE_MS = 5000;

/** In place of the whole app while the server updates. It asks again by itself every few seconds. */
export function ServerUpdatingScreen() {
  const { t } = useTranslation();
  // Any answer from Spuntino ends this screen (api.ts notes it); errors only mean "not yet".
  const probe = useQuery({
    queryKey: ['server-update-probe'],
    queryFn: () => apiFetch<VersionInfo>('/api/version'),
    refetchInterval: PROBE_MS,
    retry: false,
    gcTime: 0,
  });
  return (
    <div className="grid min-h-dvh place-items-center px-4">
      <div className="flex max-w-sm flex-col items-center gap-4 text-center">
        <ArrowsClockwise
          aria-hidden
          weight="duotone"
          className="size-16 text-primary motion-safe:animate-[spin_3s_linear_infinite]"
        />
        <div role="status" className="space-y-2">
          <h1 className="font-heading text-xl font-semibold">{t('serverUpdate.title')}</h1>
          <p className="text-pretty text-muted-foreground">{t('serverUpdate.text')}</p>
        </div>
        <Button className="h-11" variant="outline" disabled={probe.isFetching} onClick={() => void probe.refetch()}>
          {t('serverUpdate.retry')}
        </Button>
      </div>
    </div>
  );
}
