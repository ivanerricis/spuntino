import { CheckCircle, HardDrives, PencilSimple, Plus, Trash, WarningCircle } from '@phosphor-icons/react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import {
  backupDestinationRequest,
  type BackupDestinationDto,
  type BackupDestinationRequest,
  type BackupErrorCode,
  type BackupOverview,
} from '@shared/backup';
import { ReauthDialog } from '@/components/auth/reauth-dialog';
import { FormField, issuesToFields } from '@/components/form-field';
import { Badge } from '@/components/ui/badge';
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
import { Switch } from '@/components/ui/switch';
import { adminApi, adminKeys, useDateFormat } from '@/lib/admin';
import { ApiRequestError } from '@/lib/api';
import { errorText } from '@/lib/auth';
import { ReauthCancelled, useReauth } from '@/lib/use-reauth';

const reasonKey = (code: BackupErrorCode | null) => `admin.backup.errors.${code ?? 'unknown'}`;

/** \\nas\backup\spuntino, as Windows and most NAS show it. */
function uncPath(d: Pick<BackupDestinationDto, 'host' | 'share' | 'path'>): string {
  return `\\\\${d.host}\\${d.share}${d.path ? `\\${d.path.replaceAll('/', '\\')}` : ''}`;
}

/**
 * Copies on SMB/NAS shares (docs/analisi.md §10.3): every backup is also copied, verified, to each active
 * destination. The password never comes back from the server; leaving the field empty keeps it.
 */
export function DestinationsCard({ data }: { data: BackupOverview }) {
  const { t } = useTranslation();
  const when = useDateFormat({ dateStyle: 'medium', timeStyle: 'short' });
  const [editing, setEditing] = useState<BackupDestinationDto | 'new' | null>(null);
  const [deleting, setDeleting] = useState<BackupDestinationDto | null>(null);
  return (
    <Card className="gap-0 px-0 py-0">
      <div className="space-y-1 px-5 pt-5 pb-3">
        <h2 className="text-lg font-semibold">{t('admin.backup.nas.title')}</h2>
        <p className="text-sm text-pretty text-muted-foreground">{t('admin.backup.nas.intro')}</p>
      </div>
      {data.destinations.length === 0 ? (
        <p className="border-t px-5 py-4 text-sm text-muted-foreground">{t('admin.backup.nas.empty')}</p>
      ) : (
        <ul className="divide-y border-t" aria-label={t('admin.backup.nas.listLabel')}>
          {data.destinations.map((d) => (
            <li key={d.id} className="flex flex-col gap-2 px-5 py-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex min-w-0 items-start gap-3">
                <HardDrives aria-hidden weight="duotone" className="mt-0.5 size-6 shrink-0 text-primary" />
                <div className="min-w-0 space-y-1">
                  <p className="flex flex-wrap items-center gap-2 font-medium">
                    {d.name}
                    {d.enabled ? null : <Badge variant="secondary">{t('admin.backup.nas.disabled')}</Badge>}
                  </p>
                  <p className="font-mono text-sm break-all text-muted-foreground">{uncPath(d)}</p>
                  {d.lastTestAt ? (
                    <p
                      className={`flex items-start gap-1.5 text-sm ${d.lastTestOk ? 'text-muted-foreground' : 'text-destructive'}`}
                    >
                      {d.lastTestOk ? (
                        <CheckCircle aria-hidden weight="fill" className="mt-0.5 size-4 shrink-0 text-success" />
                      ) : (
                        <WarningCircle aria-hidden weight="fill" className="mt-0.5 size-4 shrink-0" />
                      )}
                      <span>
                        {d.lastTestOk
                          ? t('admin.backup.nas.lastTestOk', { date: when(d.lastTestAt) })
                          : t('admin.backup.nas.lastTestFailed', {
                              date: when(d.lastTestAt),
                              reason: t(reasonKey(d.lastTestError)),
                            })}
                      </span>
                    </p>
                  ) : null}
                </div>
              </div>
              <div className="flex shrink-0 gap-2">
                <Button
                  variant="outline"
                  className="h-11 flex-1 sm:flex-none"
                  aria-label={t('admin.backup.nas.editLabel', { name: d.name })}
                  onClick={() => setEditing(d)}
                >
                  <PencilSimple aria-hidden className="size-5" />
                  {t('admin.backup.nas.edit')}
                </Button>
                <Button
                  variant="outline"
                  className="h-11 flex-1 sm:flex-none"
                  aria-label={t('admin.backup.nas.deleteLabel', { name: d.name })}
                  onClick={() => setDeleting(d)}
                >
                  <Trash aria-hidden className="size-5" />
                  {t('admin.backup.nas.delete')}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <div className="border-t px-5 py-4">
        <Button variant="outline" className="h-11 w-full sm:w-auto" onClick={() => setEditing('new')}>
          <Plus aria-hidden className="size-5" />
          {t('admin.backup.nas.add')}
        </Button>
      </div>
      {editing !== null ? (
        <DestinationDialog
          key={editing === 'new' ? 'new' : editing.id}
          destination={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
        />
      ) : null}
      <DeleteDestinationDialog destination={deleting} onClose={() => setDeleting(null)} />
    </Card>
  );
}

type Form = Omit<BackupDestinationRequest, 'password'> & { password: string };

function DestinationDialog({
  destination,
  onClose,
}: {
  destination: BackupDestinationDto | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const switchId = useId();
  const { run, dialogProps } = useReauth();
  const [form, setForm] = useState<Form>({
    name: destination?.name ?? '',
    enabled: destination?.enabled ?? true,
    host: destination?.host ?? '',
    share: destination?.share ?? '',
    path: destination?.path ?? '',
    domain: destination?.domain ?? '',
    username: destination?.username ?? '',
    password: '',
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [test, setTest] = useState<{ ok: boolean; text: string } | null>(null);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));

  /** Validated body, or null after showing the errors. Empty password = keep the stored one. */
  const body = (): BackupDestinationRequest | null => {
    const parsed = backupDestinationRequest.safeParse({
      ...form,
      password: form.password === '' ? null : form.password,
    });
    // A new destination needs a password: reported together with the other fields.
    const missing = !destination && !form.password ? { password: 'admin.errors.smb_password' } : {};
    const all = { ...missing, ...(parsed.success ? {} : issuesToFields(parsed.error.issues)) };
    if (!parsed.success || Object.keys(all).length > 0) {
      setErrors(all);
      return null;
    }
    setErrors({});
    return { ...parsed.data, password: parsed.data.password ?? null };
  };
  const fail = (err: unknown) => {
    if (err instanceof ReauthCancelled) return;
    if (err instanceof ApiRequestError && Object.keys(err.fields).length) setErrors(err.fields);
    else toast.error(errorText(t, err));
  };

  const tester = useMutation({
    mutationFn: (b: BackupDestinationRequest) =>
      run(() =>
        adminApi.testDestination({
          destinationId: destination?.id ?? null,
          host: b.host,
          share: b.share,
          path: b.path,
          domain: b.domain,
          username: b.username,
          password: b.password ?? null,
        }),
      ),
    onMutate: () => setTest(null),
    onSuccess: (res) => {
      setTest(
        res.ok
          ? { ok: true, text: t('admin.backup.nas.testOk') }
          : { ok: false, text: t('admin.backup.nas.testFailed', { reason: t(reasonKey(res.errorCode)) }) },
      );
      if (destination) void qc.invalidateQueries({ queryKey: adminKeys.backups });
    },
    onError: fail,
  });
  const save = useMutation({
    mutationFn: (b: BackupDestinationRequest) =>
      run(() => (destination ? adminApi.updateDestination(destination.id, b) : adminApi.createDestination(b))),
    onSuccess: async () => {
      toast.success(t('admin.backup.nas.saved'));
      await qc.invalidateQueries({ queryKey: adminKeys.backups });
      onClose();
    },
    onError: fail,
  });
  const err = (k: keyof Form) => (errors[k] ? t(errors[k]) : null);
  const text = (k: 'name' | 'host' | 'share' | 'path' | 'domain' | 'username', extra: Record<string, unknown> = {}) => (
    <FormField
      id={`nas-${k}`}
      label={t(`admin.backup.nas.fields.${k}`)}
      hint={k === 'path' || k === 'domain' || k === 'host' ? t(`admin.backup.nas.hints.${k}`) : undefined}
      error={err(k)}
      required={k !== 'path' && k !== 'domain'}
    >
      {(ids) => (
        <Input
          id={ids.id}
          aria-describedby={ids.describedBy}
          aria-invalid={ids.invalid}
          aria-required={ids.required}
          value={form[k]}
          onChange={(e) => set(k, e.target.value)}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          className="h-11"
          {...extra}
        />
      )}
    </FormField>
  );

  return (
    <>
      <Dialog open onOpenChange={(o) => !o && onClose()}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{t(destination ? 'admin.backup.nas.editTitle' : 'admin.backup.nas.addTitle')}</DialogTitle>
            <DialogDescription>{t('admin.backup.nas.formIntro')}</DialogDescription>
          </DialogHeader>
          <form
            noValidate
            className="space-y-1"
            onSubmit={(e) => {
              e.preventDefault();
              const b = body();
              if (b) save.mutate(b);
            }}
          >
            {text('name')}
            <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
              {text('host', { inputMode: 'url' })}
              {text('share')}
            </div>
            {text('path')}
            <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
              {text('username')}
              {text('domain')}
            </div>
            <FormField
              id="nas-password"
              label={t('admin.backup.nas.fields.password')}
              hint={destination?.passwordSet ? t('admin.backup.nas.hints.passwordKeep') : undefined}
              error={err('password')}
              required={!destination}
            >
              {(ids) => (
                <Input
                  id={ids.id}
                  type="password"
                  aria-describedby={ids.describedBy}
                  aria-invalid={ids.invalid}
                  aria-required={ids.required}
                  value={form.password}
                  onChange={(e) => set('password', e.target.value)}
                  placeholder={destination?.passwordSet ? '••••••••' : undefined}
                  autoComplete="new-password"
                  className="h-11"
                />
              )}
            </FormField>
            <div className="flex min-h-11 items-center justify-between gap-4 pb-2">
              <label htmlFor={switchId} className="flex-1 cursor-pointer">
                <span className="block font-medium">{t('admin.backup.nas.enabled')}</span>
                <span className="block text-sm text-muted-foreground">{t('admin.backup.nas.enabledHint')}</span>
              </label>
              <Switch id={switchId} checked={form.enabled} onCheckedChange={(v) => set('enabled', v)} />
            </div>
            {/* Reserved line: the test result appears without moving the buttons. */}
            <p
              role="status"
              aria-live="polite"
              className={`flex min-h-6 items-start gap-1.5 text-sm ${test && !test.ok ? 'text-destructive' : 'text-muted-foreground'}`}
            >
              {tester.isPending ? t('admin.backup.nas.testing') : (test?.text ?? '')}
            </p>
            <DialogFooter className="pt-2">
              <Button
                type="button"
                variant="outline"
                className="h-11 sm:mr-auto"
                disabled={tester.isPending}
                onClick={() => {
                  const b = body();
                  if (b) tester.mutate(b);
                }}
              >
                {t('admin.backup.nas.test')}
              </Button>
              <Button type="button" variant="outline" className="h-11" onClick={onClose}>
                {t('common.cancel')}
              </Button>
              <Button type="submit" className="h-11" disabled={save.isPending}>
                {t('common.save')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <ReauthDialog {...dialogProps} />
    </>
  );
}

function DeleteDestinationDialog({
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
              className="h-11 bg-destructive text-white hover:bg-destructive/90"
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
