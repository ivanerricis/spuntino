import {
  ArrowCounterClockwise,
  ArrowsClockwise,
  CheckCircle,
  CircleNotch,
  Clock,
  DownloadSimple,
  FolderSimple,
  Key,
  Play,
  ShieldCheck,
  WarningCircle,
} from '@phosphor-icons/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import {
  RESTORE_CONFIRM_WORD,
  backupSettingsRequest,
  type BackupOverview,
  type BackupRunDto,
  type BackupSettingsDto,
} from '@shared/backup';
import { ReauthDialog } from '@/components/auth/reauth-dialog';
import { FormField } from '@/components/form-field';
import { issuesToFields } from '@/components/form-issues';
import { LoadingBlock } from '@/components/loading-skeletons';
import { PageHeader } from '@/components/page-header';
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
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { adminApi, adminKeys, downloadUrl, formatBytes, useDateFormat } from '@/lib/admin';
import { ApiRequestError } from '@/lib/api';
import { errorText } from '@/lib/auth';
import { startRestoreWatch } from '@/lib/restore-watch';
import { ReauthCancelled, useReauth } from '@/lib/use-reauth';
import { cn } from '@/lib/utils';
import { DestinationsCard } from './backup-destinations';
import { AdminOnly, BackLink } from './shared';
import { ScheduleFields } from './schedule-fields';

export function AdminBackupPage() {
  const { t } = useTranslation();
  return (
    <>
      <BackLink to="/impostazioni">{t('admin.backSettings')}</BackLink>
      <PageHeader title={t('admin.backup.title')}>{t('admin.backup.intro')}</PageHeader>
      <AdminOnly>
        <BackupLoader />
      </AdminOnly>
    </>
  );
}

function BackupLoader() {
  const { t } = useTranslation();
  const q = useQuery({
    queryKey: adminKeys.backups,
    queryFn: adminApi.backups,
    // While a backup runs, follow it.
    refetchInterval: (query) => (query.state.data?.running ? 2000 : false),
  });
  if (q.isPending) {
    return (
      <LoadingBlock>
        <div className="space-y-4">
          <Skeleton className="h-44 rounded-2xl" />
          <Skeleton className="h-80 rounded-2xl" />
          <Skeleton className="h-64 rounded-2xl" />
        </div>
      </LoadingBlock>
    );
  }
  if (q.isLoadingError) return <p>{errorText(t, q.error)}</p>;
  return (
    <div className="space-y-4">
      <RunCard data={q.data} />
      <DestinationsCard data={q.data} />
      <ScheduleCard key={JSON.stringify(q.data.settings)} data={q.data} />
      <HistoryCard data={q.data} />
    </div>
  );
}

const reason = (t: (k: string) => string, code: string | null) => t(`admin.backup.errors.${code ?? 'unknown'}`);

function RunCard({ data }: { data: BackupOverview }) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const { run, dialogProps } = useReauth();
  const lang = i18n.resolvedLanguage ?? 'it';
  // Announce the end of a backup this page started.
  const followed = useRef<string | null>(null);
  useEffect(() => {
    if (!followed.current) return;
    const r = data.runs.find((x) => x.id === followed.current);
    if (!r || r.status === 'running') return;
    followed.current = null;
    const failedCopies = r.copies.filter((c) => c.status === 'failed');
    if (r.status === 'success' && failedCopies.length > 0)
      toast.warning(t('admin.backup.doneCopyFailed', { names: failedCopies.map((c) => c.destinationName).join(', ') }));
    else if (r.status === 'success') toast.success(t('admin.backup.done'));
    else toast.error(t('admin.backup.failedToast', { reason: reason(t, r.errorCode) }));
  }, [data.runs, t]);
  const start = useMutation({
    mutationFn: () => run(() => adminApi.runBackup()),
    onSuccess: async ({ runId }) => {
      followed.current = runId;
      toast.success(t('admin.backup.started'));
      await qc.invalidateQueries({ queryKey: adminKeys.backups });
    },
    onError: (err) => {
      if (err instanceof ReauthCancelled) return;
      toast.error(errorText(t, err));
    },
  });
  return (
    <Card className="gap-3 px-5 py-5">
      <h2 className="text-lg font-semibold">{t('admin.backup.now')}</h2>
      <Button
        className="h-11 w-full sm:w-auto sm:self-start"
        disabled={data.running || start.isPending}
        onClick={() => start.mutate()}
      >
        {data.running ? (
          <CircleNotch aria-hidden className="size-5 motion-safe:animate-spin" />
        ) : (
          <Play aria-hidden weight="fill" className="size-5" />
        )}
        {t('admin.backup.runNow')}
      </Button>
      {/* Reserved line: the status appears without moving anything. */}
      <p role="status" aria-live="polite" className="min-h-6 text-sm text-muted-foreground">
        {data.running ? t('admin.backup.running') : ''}
      </p>
      <div className="flex items-start gap-3 rounded-xl bg-muted px-4 py-3 text-sm">
        <FolderSimple aria-hidden weight="duotone" className="mt-0.5 size-5 shrink-0 text-primary" />
        <div className="min-w-0">
          <p className="font-medium">{t('admin.backup.destination')}</p>
          <p className="font-mono break-all">{data.destination.path}</p>
          {data.destination.freeBytes !== null ? (
            <p className="text-muted-foreground">
              {t('admin.backup.free', { size: formatBytes(data.destination.freeBytes, lang) })}
            </p>
          ) : null}
          {data.destination.low ? (
            <p className="mt-1 flex items-start gap-1.5 text-destructive">
              <WarningCircle aria-hidden weight="fill" className="mt-0.5 size-4 shrink-0" />
              <span>{t('admin.backup.lowSpace')}</span>
            </p>
          ) : null}
        </div>
      </div>
      <div className="flex items-start gap-3 text-sm text-muted-foreground">
        <Key aria-hidden weight="duotone" className="mt-0.5 size-5 shrink-0 text-primary" />
        <p className="text-pretty">{t('admin.backup.keyNote')}</p>
      </div>
      <ReauthDialog {...dialogProps} />
    </Card>
  );
}

function ScheduleCard({ data }: { data: BackupOverview }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const switchId = useId();
  const when = useDateFormat({ dateStyle: 'full', timeStyle: 'short' });
  const { run, dialogProps } = useReauth();
  const [form, setForm] = useState<BackupSettingsDto>(data.settings);
  const [keepText, setKeepText] = useState(String(data.settings.keepLast));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = <K extends keyof BackupSettingsDto>(k: K, v: BackupSettingsDto[K]) => setForm((f) => ({ ...f, [k]: v }));
  const save = useMutation({
    mutationFn: (body: BackupSettingsDto) => run(() => adminApi.saveBackupSettings(body)),
    onSuccess: (overview) => {
      qc.setQueryData(adminKeys.backups, overview);
      toast.success(t('admin.backup.saved'));
    },
    onError: (err) => {
      if (err instanceof ReauthCancelled) return;
      if (err instanceof ApiRequestError && Object.keys(err.fields).length) setErrors(err.fields);
      else toast.error(errorText(t, err));
    },
  });
  const err = (k: keyof BackupSettingsDto) => (errors[k] ? t(errors[k]) : null);

  return (
    <Card className="px-5 py-5">
      {/* Title, explanation and on/off switch in one row: the switch is named by the title. */}
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 id={`${switchId}-title`} className="text-lg font-semibold">
            {t('admin.backup.schedule')}
          </h2>
          <p id={`${switchId}-hint`} className="text-sm text-muted-foreground">
            {t('admin.backup.enabledHint')}
          </p>
        </div>
        <Switch
          id={switchId}
          aria-labelledby={`${switchId}-title`}
          aria-describedby={`${switchId}-hint`}
          checked={form.enabled}
          onCheckedChange={(v) => set('enabled', v)}
          className="mt-1"
        />
      </div>
      <form
        noValidate
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          const body = {
            ...form,
            weekday: form.frequency === 'weekly' ? (form.weekday ?? 1) : null,
            keepLast: /^\d+$/.test(keepText.trim()) ? Number(keepText.trim()) : Number.NaN,
          };
          const parsed = backupSettingsRequest.safeParse(body);
          if (!parsed.success) {
            setErrors(issuesToFields(parsed.error.issues));
            return;
          }
          setErrors({});
          save.mutate(parsed.data);
        }}
      >
        {/* Daily: three fields in a row when the card is wide enough; weekly adds the day, in a 2×2 grid. */}
        <div className="@container pt-4">
          <div
            className={cn(
              'grid grid-cols-1 gap-x-4',
              form.frequency === 'weekly' ? '@sm:grid-cols-2' : '@sm:grid-cols-2 @lg:grid-cols-3',
            )}
          >
            <ScheduleFields
              idPrefix="backup"
              frequency={form.frequency}
              weekday={form.weekday}
              timeLocal={form.timeLocal}
              defaultWeekday={1}
              timeZone={data.timeZone}
              err={err}
              onChange={(patch) => setForm((f) => ({ ...f, ...patch }))}
            />
            <FormField
              id="backup-keep"
              label={t('admin.backup.keepLast')}
              hint={t('admin.backup.keepLastHint')}
              hintBelow
              error={err('keepLast')}
            >
              {(ids) => (
                <Input
                  id={ids.id}
                  inputMode="numeric"
                  aria-describedby={ids.describedBy}
                  aria-invalid={ids.invalid}
                  value={keepText}
                  onChange={(e) => setKeepText(e.target.value)}
                  className="h-11"
                  autoComplete="off"
                />
              )}
            </FormField>
          </div>
        </div>
        {/* The next run shares the row with Save: no empty line when automatic backups are off. */}
        <div className="flex flex-wrap items-center justify-end gap-x-4 gap-y-2">
          {data.nextRunAt ? (
            <p className="mr-auto text-sm text-muted-foreground">
              {t('admin.backup.nextRun', { date: when(data.nextRunAt) })}
            </p>
          ) : null}
          <Button type="submit" className="h-11" disabled={save.isPending}>
            {t('common.save')}
          </Button>
        </div>
      </form>
      <ReauthDialog {...dialogProps} />
    </Card>
  );
}

function HistoryCard({ data }: { data: BackupOverview }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.resolvedLanguage ?? 'it';
  const when = useDateFormat({ dateStyle: 'medium', timeStyle: 'short' });
  const { run, dialogProps } = useReauth();
  const qc = useQueryClient();
  const [restoring, setRestoring] = useState<BackupRunDto | null>(null);
  const download = useMutation({
    mutationFn: (id: string) => run(() => adminApi.prepareDownload(id)),
    onSuccess: ({ url }) => downloadUrl(url),
    onError: (err) => onError(err),
  });
  const onStarted = (message: string) => async () => {
    toast.success(message);
    await qc.invalidateQueries({ queryKey: adminKeys.backups });
  };
  const onError = (err: unknown) => {
    if (err instanceof ReauthCancelled) return;
    toast.error(errorText(t, err));
  };
  const retry = useMutation({
    mutationFn: (id: string) => run(() => adminApi.retryBackupCopies(id)),
    onSuccess: onStarted(t('admin.backup.retryStarted')),
    onError,
  });
  const test = useMutation({
    mutationFn: (id: string) => run(() => adminApi.testRestore(id)),
    onSuccess: onStarted(t('admin.backup.testStarted')),
    onError,
  });
  const active = new Set(data.destinations.filter((d) => d.enabled).map((d) => d.id));
  return (
    <Card className="gap-0 px-0 py-0">
      <h2 className="px-5 pt-5 pb-3 text-lg font-semibold">{t('admin.backup.history')}</h2>
      {data.runs.length === 0 ? (
        <p className="px-5 pb-5 text-muted-foreground">{t('admin.backup.empty')}</p>
      ) : (
        <ol className="divide-y border-t" aria-label={t('admin.backup.history')}>
          {data.runs.map((r) => {
            const date = when(r.startedAt);
            const tested = data.restoreTest?.runId === r.id ? data.restoreTest : null;
            const canRetry =
              r.status === 'success' && r.copies.some((c) => c.status === 'failed' && active.has(c.destinationId));
            return (
              <li key={r.id} className="flex flex-col gap-2 px-5 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0 space-y-1">
                  <p className="font-medium tabular-nums">{date}</p>
                  <p className="flex flex-wrap items-center gap-1.5 text-sm text-muted-foreground">
                    <Badge
                      variant={r.status === 'failed' ? 'destructive' : r.status === 'running' ? 'secondary' : 'outline'}
                    >
                      {t(`admin.backup.status.${r.status}`)}
                    </Badge>
                    <span>{t(`admin.backup.trigger.${r.trigger}`)}</span>
                    {r.sizeBytes !== null ? <span>· {formatBytes(r.sizeBytes, lang)}</span> : null}
                    {r.status === 'success' && !r.available ? <span>· {t('admin.backup.removed')}</span> : null}
                  </p>
                  {r.status === 'failed' ? <p className="text-sm text-destructive">{reason(t, r.errorCode)}</p> : null}
                  {r.copies.length > 0 ? (
                    <ul className="flex flex-wrap gap-x-3 gap-y-1 text-sm" aria-label={t('admin.backup.copiesLabel')}>
                      {r.status === 'success' && !r.local ? (
                        <li className="text-muted-foreground">{t('admin.backup.onlyNas')}</li>
                      ) : null}
                      {r.copies.map((c) => (
                        <li
                          key={c.destinationId}
                          className={`flex items-center gap-1 ${c.status === 'failed' ? 'text-destructive' : 'text-muted-foreground'}`}
                        >
                          {c.status === 'success' ? (
                            <CheckCircle aria-hidden weight="fill" className="size-4 shrink-0 text-success" />
                          ) : c.status === 'failed' ? (
                            <WarningCircle aria-hidden weight="fill" className="size-4 shrink-0" />
                          ) : c.status === 'waiting' ? (
                            <Clock aria-hidden className="size-4 shrink-0" />
                          ) : (
                            <CircleNotch aria-hidden className="size-4 shrink-0 motion-safe:animate-spin" />
                          )}
                          <span>
                            {c.status === 'failed'
                              ? t('admin.backup.copyFailed', {
                                  name: c.destinationName,
                                  reason: reason(t, c.errorCode),
                                })
                              : t(`admin.backup.copy.${c.status}`, { name: c.destinationName })}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  {tested ? (
                    <p
                      className={`text-sm ${tested.status === 'failed' ? 'text-destructive' : 'text-muted-foreground'}`}
                    >
                      {tested.status === 'failed'
                        ? t('admin.backup.test.failed', { reason: reason(t, tested.errorCode) })
                        : t(`admin.backup.test.${tested.status}`)}
                    </p>
                  ) : null}
                </div>
                {/* As many per line as their words allow; the others wrap. */}
                {r.available ? (
                  <div className="flex shrink-0 flex-wrap gap-2 sm:max-w-80 sm:justify-end">
                    {canRetry ? (
                      <Button
                        variant="outline"
                        className="h-auto min-h-11 max-w-full flex-auto whitespace-normal sm:flex-none"
                        aria-label={t('admin.backup.retryLabel', { date })}
                        disabled={data.running || retry.isPending}
                        onClick={() => retry.mutate(r.id)}
                      >
                        <ArrowsClockwise aria-hidden className="size-5" />
                        {t('admin.backup.retry')}
                      </Button>
                    ) : null}
                    <Button
                      variant="outline"
                      className="h-auto min-h-11 max-w-full flex-auto whitespace-normal sm:flex-none"
                      aria-label={t('admin.backup.testLabel', { date })}
                      disabled={data.running || test.isPending}
                      onClick={() => test.mutate(r.id)}
                    >
                      <ShieldCheck aria-hidden className="size-5" />
                      {t('admin.backup.testRestore')}
                    </Button>
                    <Button
                      variant="outline"
                      className="h-auto min-h-11 max-w-full flex-auto whitespace-normal sm:flex-none"
                      aria-label={t('admin.backup.downloadLabel', { date })}
                      disabled={download.isPending}
                      onClick={() => download.mutate(r.id)}
                    >
                      <DownloadSimple aria-hidden className="size-5" />
                      {t('admin.backup.download')}
                    </Button>
                    <Button
                      variant="outline"
                      className="h-auto min-h-11 max-w-full flex-auto whitespace-normal sm:flex-none"
                      aria-label={t('admin.backup.restoreLabel', { date })}
                      disabled={data.running}
                      onClick={() => setRestoring(r)}
                    >
                      <ArrowCounterClockwise aria-hidden className="size-5" />
                      {t('admin.backup.restore')}
                    </Button>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ol>
      )}
      <RestoreDialog run={restoring} onClose={() => setRestoring(null)} />
      <ReauthDialog {...dialogProps} />
    </Card>
  );
}

function RestoreDialog({ run: backup, onClose }: { run: BackupRunDto | null; onClose: () => void }) {
  const { t } = useTranslation();
  const when = useDateFormat({ dateStyle: 'long', timeStyle: 'short' });
  const { run, dialogProps } = useReauth();
  const [typed, setTyped] = useState('');
  const [error, setError] = useState<string | null>(null);
  const matches = typed.trim() === RESTORE_CONFIRM_WORD;
  const close = () => {
    setTyped('');
    setError(null);
    onClose();
  };
  const restore = useMutation({
    mutationFn: (id: string) => run(() => adminApi.restore(id, typed.trim())),
    onSuccess: ({ restoreId: id }) => {
      setTyped('');
      setError(null);
      onClose();
      // The wait lives at the root of the app: this page unmounts when the API starts answering 503.
      startRestoreWatch(id);
    },
    onError: (err) => {
      if (err instanceof ReauthCancelled) return;
      if (err instanceof ApiRequestError && err.fields.confirm) setError(t(err.fields.confirm));
      else setError(errorText(t, err));
    },
  });
  return (
    <>
      <Dialog open={backup !== null} onOpenChange={(o) => !o && close()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('admin.backup.restoreTitle')}</DialogTitle>
            <DialogDescription>
              {backup ? t('admin.backup.restoreText', { date: when(backup.startedAt) }) : ''}
            </DialogDescription>
          </DialogHeader>
          <ul className="list-disc space-y-1 pl-5 text-sm">
            <li className="font-medium text-destructive">{t('admin.backup.restoreLost')}</li>
            <li>{t('admin.backup.restoreSafety')}</li>
            <li>{t('admin.backup.restoreSignOut')}</li>
            <li>{t('admin.backup.restoreAccounts')}</li>
          </ul>
          <form
            noValidate
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (!backup) return;
              if (!matches) {
                setError(t('admin.errors.confirm_word'));
                return;
              }
              setError(null);
              restore.mutate(backup.id);
            }}
          >
            <FormField
              id="restore-confirm"
              label={t('admin.backup.restoreConfirmLabel', { word: RESTORE_CONFIRM_WORD })}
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
                  autoCapitalize="characters"
                  spellCheck={false}
                  className="h-11 font-mono"
                />
              )}
            </FormField>
            <DialogFooter>
              <Button type="button" variant="outline" className="h-11" onClick={close}>
                {t('common.cancel')}
              </Button>
              <Button type="submit" variant="destructive" className="h-11" disabled={!matches || restore.isPending}>
                {t('admin.backup.restoreConfirm')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <ReauthDialog {...dialogProps} />
    </>
  );
}
