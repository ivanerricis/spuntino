import { WifiSlash } from '@phosphor-icons/react';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { applyUpdate, useOnline, usePwa } from '@/lib/pwa';

/**
 * "Nuova versione disponibile": a persistent toast while a new version waits. Only the user applies it (the
 * page reloads), never on its own while something is being typed; ignored, it applies at the next cold start.
 */
export function UpdatePrompt() {
  const { t } = useTranslation();
  const { updateReady } = usePwa();
  useEffect(() => {
    if (!updateReady) return;
    toast(t('pwa.updateTitle'), {
      id: 'pwa-update',
      description: t('pwa.updateText'),
      duration: Number.POSITIVE_INFINITY,
      action: { label: t('pwa.update'), onClick: applyUpdate },
    });
  }, [updateReady, t]);
  return null;
}

/** Line for the page's status region while the device is offline (the data needs the server). */
export function OfflineNotice() {
  const { t } = useTranslation();
  const online = useOnline();
  if (online) return null;
  return (
    <span className="flex items-center gap-2 font-medium">
      <WifiSlash aria-hidden weight="duotone" className="size-5 shrink-0 text-primary" />
      {t('pwa.offline')}
    </span>
  );
}
