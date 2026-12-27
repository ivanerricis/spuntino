import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import type { VersionInfo } from '@shared/api-types';
import { SpuntinoLoader } from '@/components/spuntino-loader';
import { Button } from '@/components/ui/button';
import { apiFetch } from '@/lib/api';

const PROBE_MS = 5000;

/**
 * Over the whole app while the server updates: a native modal dialog, so the page below (its own open dialogs
 * included) cannot be used but keeps what was typed. It asks the server again by itself every few seconds.
 */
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
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    const open = () => {
      if (!dialog.open) dialog.showModal();
    };
    open();
    // Only the server ends this screen: the browser may still close it on a second Escape.
    dialog.addEventListener('close', open);
    // A dialog open below would take these for a tap outside itself, or an Escape, and close losing its content.
    const keep = (e: Event) => e.stopPropagation();
    const outside = ['pointerdown', 'focusin'] as const;
    for (const type of outside) dialog.addEventListener(type, keep);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      dialog.removeEventListener('close', open);
      dialog.close();
    };
  }, []);
  return createPortal(
    <dialog
      ref={ref}
      aria-labelledby="server-update-title"
      className="pointer-events-auto m-0 size-full max-h-none max-w-none place-items-center bg-background px-4 text-foreground open:grid"
    >
      <div className="flex max-w-sm flex-col items-center gap-4 text-center">
        <SpuntinoLoader className="h-24 w-20" />
        <div role="status" className="space-y-2">
          <h1 id="server-update-title" className="font-heading text-xl font-semibold">
            {t('serverUpdate.title')}
          </h1>
          <p className="text-pretty text-muted-foreground">{t('serverUpdate.text')}</p>
        </div>
        <Button className="h-11" variant="outline" disabled={probe.isFetching} onClick={() => void probe.refetch()}>
          {t('serverUpdate.retry')}
        </Button>
      </div>
    </dialog>,
    document.body,
  );
}
