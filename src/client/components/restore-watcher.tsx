import { CircleNotch } from '@phosphor-icons/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { adminApi, adminKeys } from '@/lib/admin';
import { signedOut } from '@/lib/auth';
import { stopRestoreWatch, useRestoreWatch } from '@/lib/restore-watch';

/**
 * Full-screen wait while the server restores a backup. Mounted at the root of the app, outside the sign-in
 * gate: during the restore the API answers 503 and at the end every session is closed, so the admin pages
 * may unmount. It polls the public status route, then sends the admin to sign in, or reports the failure.
 */
export function RestoreWatcher() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const restoreId = useRestoreWatch();
  const status = useQuery({
    queryKey: ['restore-status', restoreId],
    queryFn: () => adminApi.restoreStatus(restoreId!),
    enabled: restoreId !== null,
    refetchInterval: (query) =>
      query.state.data === undefined || query.state.data?.status === 'running' ? 2000 : false,
    // A 503 or a dropped connection while the server works is expected: keep asking.
    retry: true,
    retryDelay: 2000,
    gcTime: 0,
  });
  const outcome = status.data;
  useEffect(() => {
    if (!restoreId || outcome === undefined || outcome?.status === 'running') return;
    stopRestoreWatch();
    const reason = (code: string | null) => t(`admin.backup.errors.${code ?? 'unknown'}`);
    if (outcome === null) {
      toast.error(t('admin.backup.restoreUnknown'));
      signedOut(qc);
    } else if (outcome.status === 'success') {
      toast.success(t('admin.backup.restored'));
      signedOut(qc);
    } else if (outcome.committed) {
      toast.error(t('admin.backup.restorePartial', { reason: reason(outcome.errorCode) }), { duration: Infinity });
      signedOut(qc);
    } else {
      toast.error(t('admin.backup.restoreFailed', { reason: reason(outcome.errorCode) }));
      void qc.invalidateQueries({ queryKey: adminKeys.backups });
    }
  }, [outcome, restoreId, qc, t]);
  return (
    <Dialog open={restoreId !== null}>
      <DialogContent
        showCloseButton={false}
        onInteractOutside={(e) => e.preventDefault()}
        onEscapeKeyDown={(e) => e.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <CircleNotch aria-hidden className="size-6 text-primary motion-safe:animate-spin" />
            {t('admin.backup.restoring')}
          </DialogTitle>
          <DialogDescription>{t('admin.backup.restoringText')}</DialogDescription>
        </DialogHeader>
      </DialogContent>
    </Dialog>
  );
}
