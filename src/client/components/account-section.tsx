import { DownloadSimple, FileArchive, MapPinPlus, Trash } from '@phosphor-icons/react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { toast } from 'sonner';
import type { ProfileDto } from '@shared/profile';
import { ReauthDialog } from '@/components/auth/reauth-dialog';
import { FormField } from '@/components/form-field';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { accountApi, formatBytes } from '@/lib/admin';
import { ApiRequestError } from '@/lib/api';
import { errorText, signedOut } from '@/lib/auth';
import { ReauthCancelled, useReauth } from '@/lib/use-reauth';

/** Profile → "Your account": export my data, delete my account (30 days, an admin can cancel). */
export function AccountSection({ username, storage }: Pick<ProfileDto, 'username' | 'storage'>) {
  const { t, i18n } = useTranslation();
  const size = (bytes: number) => formatBytes(bytes, i18n.resolvedLanguage ?? 'it');
  const limit = storage.limitBytes;
  const [deleting, setDeleting] = useState(false);
  const exporter = useMutation({
    mutationFn: accountApi.exportData,
    onSuccess: () => toast.success(t('account.exported')),
    onError: (err) => toast.error(errorText(t, err)),
  });
  return (
    <Card className="gap-3 px-5 py-5">
      <h2 className="text-lg font-semibold">{t('account.title')}</h2>
      <div className="space-y-1.5">
        <p id="storage-used" className="font-medium">
          {limit === null
            ? t('account.storage', { used: size(storage.usedBytes) })
            : t('account.storageOf', { used: size(storage.usedBytes), limit: size(limit) })}
        </p>
        {limit === null ? null : (
          <meter
            aria-labelledby="storage-used"
            className="storage-meter"
            min={0}
            max={limit}
            high={limit * 0.9}
            value={Math.min(storage.usedBytes, limit)}
          />
        )}
        <p className="text-sm text-pretty text-muted-foreground">
          {t(limit !== null && storage.usedBytes >= limit * 0.9 ? 'account.storageFull' : 'account.storageHint')}
        </p>
      </div>
      <div className="space-y-1">
        <Button asChild variant="outline" className="h-11 w-full justify-start">
          <Link to="/importa">
            <MapPinPlus aria-hidden className="size-5" />
            {t('places.import.title')}
          </Link>
        </Button>
        <p className="text-sm text-muted-foreground">{t('places.import.entryHint')}</p>
      </div>
      <div className="space-y-1">
        <Button
          variant="outline"
          className="h-11 w-full justify-start"
          disabled={exporter.isPending}
          onClick={() => exporter.mutate()}
        >
          <DownloadSimple aria-hidden className="size-5" />
          {t('account.export')}
        </Button>
        <p className="text-sm text-muted-foreground">{t('account.exportHint')}</p>
      </div>
      <div className="space-y-1">
        <Button variant="outline" className="h-11 w-full justify-start" onClick={accountApi.exportArchive}>
          <FileArchive aria-hidden className="size-5" />
          {t('account.archive')}
        </Button>
        <p className="text-sm text-muted-foreground">{t('account.archiveHint')}</p>
      </div>
      <div className="space-y-1">
        <Button
          variant="outline"
          className="h-11 w-full justify-start border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive dark:bg-background dark:hover:bg-destructive/10"
          onClick={() => setDeleting(true)}
        >
          <Trash aria-hidden className="size-5" />
          {t('account.delete')}
        </Button>
        <p className="text-sm text-muted-foreground">{t('account.deleteHint')}</p>
      </div>
      <DeleteAccountDialog open={deleting} username={username} onClose={() => setDeleting(false)} />
    </Card>
  );
}

function DeleteAccountDialog({ open, username, onClose }: { open: boolean; username: string; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { run, dialogProps } = useReauth();
  const [typed, setTyped] = useState('');
  const [error, setError] = useState<string | null>(null);
  const matches = typed.trim().toLowerCase() === username;
  const remove = useMutation({
    mutationFn: () => run(() => accountApi.remove(typed.trim().toLowerCase())),
    onSuccess: () => {
      toast.success(t('admin.users.deleted'));
      signedOut(qc);
    },
    onError: (err) => {
      if (err instanceof ReauthCancelled) return;
      if (err instanceof ApiRequestError && err.fields.username) setError(t(err.fields.username));
      else setError(errorText(t, err));
    },
  });
  const close = () => {
    setTyped('');
    setError(null);
    onClose();
  };
  return (
    <>
      <Dialog open={open} onOpenChange={(o) => !o && close()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('account.deleteTitle')}</DialogTitle>
            <DialogDescription>{t('account.deleteText')}</DialogDescription>
          </DialogHeader>
          <form
            noValidate
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (!matches) {
                setError(t('admin.errors.confirm_username'));
                return;
              }
              setError(null);
              remove.mutate();
            }}
          >
            <FormField
              id="delete-account-confirm"
              label={t('account.confirmLabel', { username })}
              hint={t('account.exportFirst')}
              error={error}
              required
            >
              {(ids) => (
                <Input
                  id={ids.id}
                  aria-describedby={ids.describedBy}
                  aria-invalid={ids.invalid}
                  aria-required={ids.required}
                  value={typed}
                  onChange={(e) => setTyped(e.target.value)}
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  className="h-11"
                />
              )}
            </FormField>
            <DialogFooter>
              <Button type="button" variant="outline" className="h-11" onClick={close}>
                {t('common.cancel')}
              </Button>
              <Button type="submit" variant="destructive" className="h-11" disabled={!matches || remove.isPending}>
                {t('account.confirm')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <ReauthDialog {...dialogProps} />
    </>
  );
}
