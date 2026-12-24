import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { BackupDestinationDto } from '@shared/backup';
import { ReauthDialog } from '@/components/auth/reauth-dialog';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { adminApi, adminKeys } from '@/lib/admin';
import { errorText } from '@/lib/auth';
import { ReauthCancelled, useReauth } from '@/lib/use-reauth';

export function DeleteDestinationDialog({
  destination,
  onClose,
}: {
  destination: BackupDestinationDto | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { run, dialogProps } = useReauth();
  const remove = useMutation({
    mutationFn: (id: string) => run(() => adminApi.deleteDestination(id)),
    onSuccess: async () => {
      toast.success(t('admin.backup.nas.deleted'));
      await qc.invalidateQueries({ queryKey: adminKeys.backups });
      onClose();
    },
    onError: (err) => {
      if (err instanceof ReauthCancelled) return;
      toast.error(errorText(t, err));
    },
  });
  return (
    <>
      <Dialog open={destination !== null} onOpenChange={(o) => !o && onClose()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('admin.backup.nas.deleteTitle', { name: destination?.name ?? '' })}</DialogTitle>
            <DialogDescription>{t('admin.backup.nas.deleteText')}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" className="h-11" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button
              type="button"
              variant="destructive"
              className="h-11"
              disabled={remove.isPending}
              onClick={() => destination && remove.mutate(destination.id)}
            >
              {t('admin.backup.nas.delete')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ReauthDialog {...dialogProps} />
    </>
  );
}
