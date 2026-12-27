import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { applyUpdate, usePwa } from '@/lib/pwa';
import { useServerUpdate } from '@/lib/server-update';
import { hasUnsaved } from '@/lib/unsaved';

const RETRY_MS = 5000;

/**
 * A new version waits: once the server runs it and its update is over, the page reloads by itself. With something
 * not saved yet, a persistent toast offers "Aggiorna" instead, and the reload comes when nothing can be lost.
 */
export function UpdatePrompt() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { updateReady, serverVersion } = usePwa();
  const { announced, updating } = useServerUpdate();
  // Not the version of a release that was put back: the server must really be another one.
  const reload = updateReady && !announced && !updating && serverVersion !== null && serverVersion !== __APP_VERSION__;
  useEffect(() => {
    if (!reload) return;
    const attempt = () => {
      if (hasUnsaved() || qc.isMutating() > 0) return false;
      applyUpdate();
      return true;
    };
    if (attempt()) return;
    const timer = setInterval(() => {
      if (attempt()) clearInterval(timer);
    }, RETRY_MS);
    return () => clearInterval(timer);
  }, [reload, qc]);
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
