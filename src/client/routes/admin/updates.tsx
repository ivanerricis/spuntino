import {
  ArrowCircleUp,
  ArrowClockwise,
  ArrowsClockwise,
  CheckCircle,
  CircleNotch,
  Terminal,
  WarningCircle,
} from '@phosphor-icons/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Fragment, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { updateSettingsRequest, type UpdateOverview, type UpdateSettingsDto } from '@shared/updates';
import { ReauthDialog } from '@/components/auth/reauth-dialog';
import { FormField } from '@/components/form-field';
import { issuesToFields } from '@/components/form-issues';
import { LoadingBlock } from '@/components/loading-skeletons';
import { PageHeader } from '@/components/page-header';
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { adminApi, adminKeys, useDateFormat } from '@/lib/admin';
import { ApiRequestError } from '@/lib/api';
import { errorText } from '@/lib/auth';
import { applyUpdate, usePwa } from '@/lib/pwa';
import { ReauthCancelled, useReauth } from '@/lib/use-reauth';
import { cn } from '@/lib/utils';
import { useWeekdays } from '@/lib/weekdays';
import { AdminOnly, BackLink } from './shared';

const POLL_MS = 2000;

const UPDATE_COMMAND = 'sudo /opt/spuntino/current/deploy/update.sh';

/** A long path may wrap after a slash, never inside a word. */
const withBreaks = (s: string) =>
  s.split('/').map((part, i) => (
    <Fragment key={i}>
      {i > 0 ? '/' : null}
      {i > 0 ? <wbr /> : null}
      {part}
    </Fragment>
  ));

export function AdminUpdatesPage() {
  const { t } = useTranslation();
  return (
    <>
      <BackLink to="/impostazioni">{t('admin.backSettings')}</BackLink>
      <PageHeader title={t('admin.updates.title')}>{t('admin.updates.intro')}</PageHeader>
      <AdminOnly>
        <UpdatesLoader />
      </AdminOnly>
    </>
  );
}

/** Something to follow: a request waiting for root, or a run in progress. */
const inProgress = (d: UpdateOverview | undefined) => Boolean(d && (d.pending || d.status?.state === 'running'));

/**
 * The update this browser asked for. It lives in sessionStorage because the app shell may swap the whole page for
 * "server unreachable" while the service restarts: back from there, the page must still be waiting.
 */
interface Watch {
  /** Version when the update was asked for: a different one at the end means the browser runs old code. */
  from: string;
  /** Start of the previous run: the end of *that* run must not be taken for the end of this one. */
  prevStartedAt: string | null;
  /** The expired request shown before this one: only a different one means this one expired. */
  prevNotPickedUp: string | null;
  at: number;
}
const WATCH_KEY = 'spuntino.update';
/** After this long something went wrong on the server side: stop waiting (TimeoutStartSec is 45 minutes). */
const GIVE_UP_MS = 50 * 60_000;

function readWatch(): Watch | null {
  try {
    const w = JSON.parse(sessionStorage.getItem(WATCH_KEY) ?? 'null') as Watch | null;
    return w && Date.now() - w.at < GIVE_UP_MS ? w : null;
  } catch {
    return null;
  }
}
function storeWatch(w: Watch | null): void {
  try {
    if (w) sessionStorage.setItem(WATCH_KEY, JSON.stringify(w));
    else sessionStorage.removeItem(WATCH_KEY);
  } catch {
    // Private mode: the wait still works while the page stays mounted.
  }
}

function UpdatesLoader() {
  const { t } = useTranslation();
  const [watch, setWatchState] = useState<Watch | null>(readWatch);
  const setWatch = (w: Watch | null) => {
    storeWatch(w);
    setWatchState(w);
  };
  const q = useQuery({
    queryKey: adminKeys.updates,
    queryFn: adminApi.updates,
    retry: false,
    refetchInterval: (query) => (watch || inProgress(query.state.data) ? POLL_MS : false),
  });
  // The version this page started with (or the one the update started from).
  const [first, setFirst] = useState<string | null>(() => readWatch()?.from ?? null);
  if (q.data && first === null) setFirst(q.data.currentVersion);
  if (q.isPending) {
    return (
      <LoadingBlock>
        <div className="space-y-4">
          <Skeleton className="h-44 rounded-2xl" />
          <Skeleton className="h-72 rounded-2xl" />
        </div>
      </LoadingBlock>
    );
  }
  if (!q.data) return <p>{errorText(t, q.error)}</p>;
  const data = q.data;
  // Over once the server answers again with the end of a run newer than the one before the request.
  const s = data.status;
  if (watch && !q.isError && !inProgress(data)) {
    const finished = s?.finishedAt && s.startedAt !== watch.prevStartedAt;
    const expired = data.notPickedUp && data.notPickedUp !== watch.prevNotPickedUp;
    if (finished || expired) setWatch(null);
  }
  const following = watch !== null || inProgress(data);
  return (
    <div className="space-y-4">
      <VersionCard
        data={data}
        offline={following && q.isError}
        following={following}
        onRequested={() =>
          setWatch({
            from: data.currentVersion,
            prevStartedAt: data.status?.startedAt ?? null,
            prevNotPickedUp: data.notPickedUp,
            at: Date.now(),
          })
        }
        newVersion={first !== null && data.currentVersion !== first ? data.currentVersion : null}
      />
      <ScheduleCard key={JSON.stringify(data.settings)} data={data} />
    </div>
  );
}
function VersionCard({
  data,
  offline,
  following,
  onRequested,
  newVersion,
}: {
  data: UpdateOverview;
  offline: boolean;
  following: boolean;
  onRequested: () => void;
  newVersion: string | null;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const when = useDateFormat({ dateStyle: 'medium', timeStyle: 'short' });
  const { run, dialogProps } = useReauth();
  const [confirming, setConfirming] = useState(false);
  // The new service worker, once downloaded, must take over: a plain reload would keep the old app shell.
  const { updateReady } = usePwa();
  const start = useMutation({
    mutationFn: () => run(() => adminApi.runUpdate()),
    onSuccess: (overview) => {
      onRequested();
      qc.setQueryData(adminKeys.updates, overview);
      toast.success(t('admin.updates.requested'));
    },
    onError: (err) => {
      if (err instanceof ReauthCancelled) return;
      toast.error(errorText(t, err));
    },
  });
  const check = useMutation({
    mutationFn: () => adminApi.checkUpdates(),
    onSuccess: (overview) => {
      qc.setQueryData(adminKeys.updates, overview);
      toast.success(
        overview.available
          ? t('admin.updates.available', { version: overview.available.version })
          : t('admin.updates.upToDate'),
      );
    },
    onError: (err) => toast.error(errorText(t, err)),
  });
  const s = data.status;
  const statusLine = following
    ? offline
      ? t('admin.updates.offline')
      : data.pending
        ? t('admin.updates.pending')
        : t('admin.updates.running')
    : '';

  return (
    <Card className="gap-3 px-5 py-5">
      <div className="flex items-start gap-3">
        <ArrowCircleUp aria-hidden weight="duotone" className="mt-0.5 size-6 shrink-0 text-primary" />
        <div className="min-w-0 space-y-1">
          <h2 className="text-lg font-semibold">{t('admin.updates.current', { version: data.currentVersion })}</h2>
          {!data.checkEnabled ? (
            <p className="text-sm text-muted-foreground">{t('admin.updates.checkOff')}</p>
          ) : data.available ? (
            <p className="text-sm">
              <span className="font-medium">{t('admin.updates.available', { version: data.available.version })}</span>{' '}
              <a
                href={data.available.url}
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-primary underline underline-offset-4"
              >
                {t('admin.updates.notes')}
                <span className="sr-only">{t('common.newTab')}</span>
              </a>
            </p>
          ) : (
            <p className="text-sm text-muted-foreground">{t('admin.updates.upToDate')}</p>
          )}
        </div>
      </div>

      {data.checkEnabled ? (
        <Button
          variant="outline"
          className="h-11 w-full sm:w-auto sm:self-start"
          disabled={following || check.isPending}
          onClick={() => check.mutate()}
        >
          {check.isPending ? (
            <CircleNotch aria-hidden className="size-5 motion-safe:animate-spin" />
          ) : (
            <ArrowsClockwise aria-hidden weight="bold" className="size-5" />
          )}
          {t('admin.updates.checkNow')}
        </Button>
      ) : null}

      {newVersion ? (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-primary/30 bg-accent px-4 py-3 text-sm">
          <CheckCircle aria-hidden weight="duotone" className="size-5 shrink-0 text-primary" />
          <p className="min-w-0 flex-1">{t('admin.updates.reloadHint', { version: newVersion })}</p>
          <Button className="h-11" onClick={() => (updateReady ? applyUpdate() : window.location.reload())}>
            <ArrowClockwise aria-hidden weight="bold" className="size-5" />
            {t('admin.updates.reload')}
          </Button>
        </div>
      ) : null}

      {/* Only next to the button it talks about: after an update from the terminal there is nothing to retry. */}
      {data.notPickedUp && !following && data.runnerInstalled && data.available ? (
        <div role="alert" className="flex items-start gap-3 rounded-xl bg-muted px-4 py-3 text-sm">
          <WarningCircle aria-hidden weight="duotone" className="size-5 shrink-0 text-destructive" />
          <p className="min-w-0 text-pretty break-words">
            {t('admin.updates.notPickedUp', { date: when(data.notPickedUp) })}
          </p>
        </div>
      ) : null}

      {data.runnerInstalled ? (
        data.available || following ? (
          <>
            <Button
              className="h-11 w-full sm:w-auto sm:self-start"
              disabled={following || start.isPending}
              onClick={() => setConfirming(true)}
            >
              {following ? (
                <CircleNotch aria-hidden className="size-5 motion-safe:animate-spin" />
              ) : (
                <ArrowCircleUp aria-hidden weight="fill" className="size-5" />
              )}
              {t('admin.updates.runNow')}
            </Button>
            {/* Reserved line: the status appears without moving anything. */}
            <p role="status" aria-live="polite" className="min-h-6 text-sm text-muted-foreground">
              {statusLine}
            </p>
            <p className="text-sm text-pretty text-muted-foreground">{t('admin.updates.runHint')}</p>
          </>
        ) : null
      ) : (
        <div className="flex items-start gap-3 rounded-xl bg-muted px-4 py-3 text-sm">
          <Terminal aria-hidden weight="duotone" className="mt-0.5 size-5 shrink-0 text-primary" />
          <div className="min-w-0 space-y-1">
            <p className="font-medium">{t('admin.updates.manualTitle')}</p>
            <p className="text-pretty text-muted-foreground">{t('admin.updates.manualBody')}</p>
            <code className="block font-mono">{withBreaks(UPDATE_COMMAND)}</code>
          </div>
        </div>
      )}

      {s && s.state !== 'running' ? (
        <section aria-labelledby="update-last" className="space-y-1 border-t pt-3 text-sm">
          <h3 id="update-last" className="font-medium">
            {t('admin.updates.last')}
          </h3>
          <p className="flex items-center gap-2">
            {s.state === 'failed' || s.state === 'interrupted' ? (
              <WarningCircle aria-hidden weight="duotone" className="size-5 shrink-0 text-destructive" />
            ) : (
              <CheckCircle aria-hidden weight="duotone" className="size-5 shrink-0 text-primary" />
            )}
            {t(`admin.updates.state.${s.state}`, { from: s.from ?? '?', to: s.to ?? '?' })}
          </p>
          <p className="text-muted-foreground">
            {s.finishedAt
              ? t('admin.updates.finishedAt', { date: when(s.finishedAt) })
              : t('admin.updates.startedAt', { date: when(s.startedAt) })}
          </p>
          {data.log ? (
            <details className="pt-1">
              <summary className="cursor-pointer font-medium text-primary">{t('admin.updates.log')}</summary>
              <pre className="mt-2 max-h-72 overflow-auto rounded-lg bg-muted p-3 font-mono text-xs whitespace-pre-wrap">
                {data.log}
              </pre>
            </details>
          ) : null}
        </section>
      ) : null}

      <Dialog open={confirming} onOpenChange={setConfirming}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {t('admin.updates.confirmTitle', { version: data.available?.version ?? data.currentVersion })}
            </DialogTitle>
            <DialogDescription>{t('admin.updates.confirmBody')}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" className="h-11" onClick={() => setConfirming(false)}>
              {t('common.cancel')}
            </Button>
            <Button
              className="h-11"
              onClick={() => {
                setConfirming(false);
                start.mutate();
              }}
            >
              {t('admin.updates.confirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ReauthDialog {...dialogProps} />
    </Card>
  );
}

function ScheduleCard({ data }: { data: UpdateOverview }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const switchId = useId();
  const weekdays = useWeekdays();
  const when = useDateFormat({ dateStyle: 'full', timeStyle: 'short' });
  const { run, dialogProps } = useReauth();
  const [form, setForm] = useState<UpdateSettingsDto>(data.settings);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = <K extends keyof UpdateSettingsDto>(k: K, v: UpdateSettingsDto[K]) => setForm((f) => ({ ...f, [k]: v }));
  const save = useMutation({
    mutationFn: (body: UpdateSettingsDto) => run(() => adminApi.saveUpdateSettings(body)),
    onSuccess: (overview) => {
      qc.setQueryData(adminKeys.updates, overview);
      toast.success(t('admin.updates.saved'));
    },
    onError: (err) => {
      if (err instanceof ReauthCancelled) return;
      if (err instanceof ApiRequestError && Object.keys(err.fields).length) setErrors(err.fields);
      else toast.error(errorText(t, err));
    },
  });
  const err = (k: keyof UpdateSettingsDto) => (errors[k] ? t(errors[k]) : null);

  return (
    <Card className="px-5 py-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 id={`${switchId}-title`} className="text-lg leading-snug font-semibold">
            {t('admin.updates.schedule')}
          </h2>
          <p id={`${switchId}-hint`} className="text-sm text-pretty text-muted-foreground">
            {t('admin.updates.enabledHint')}
            {!data.runnerInstalled ? ` ${t('admin.updates.scheduleNeedsRunner')}` : ''}
            {data.runnerInstalled && !data.checkEnabled ? ` ${t('admin.updates.scheduleNeedsCheck')}` : ''}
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
          const parsed = updateSettingsRequest.safeParse({
            ...form,
            weekday: form.frequency === 'weekly' ? (form.weekday ?? 7) : null,
          });
          if (!parsed.success) {
            setErrors(issuesToFields(parsed.error.issues));
            return;
          }
          setErrors({});
          save.mutate(parsed.data);
        }}
      >
        <div className="@container pt-4">
          <div
            className={cn(
              'grid grid-cols-1 gap-x-4',
              form.frequency === 'weekly' ? '@sm:grid-cols-2 @lg:grid-cols-3' : '@sm:grid-cols-2',
            )}
          >
            <FormField id="update-frequency" label={t('admin.backup.frequency')} error={err('frequency')}>
              {(ids) => (
                <Select
                  value={form.frequency}
                  onValueChange={(v) => set('frequency', v as UpdateSettingsDto['frequency'])}
                >
                  <SelectTrigger id={ids.id} aria-describedby={ids.describedBy} className="h-11 w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="daily">{t('admin.backup.daily')}</SelectItem>
                    <SelectItem value="weekly">{t('admin.backup.weekly')}</SelectItem>
                  </SelectContent>
                </Select>
              )}
            </FormField>
            {form.frequency === 'weekly' ? (
              <FormField id="update-weekday" label={t('admin.backup.weekday')} error={err('weekday')}>
                {(ids) => (
                  <Select value={String(form.weekday ?? 7)} onValueChange={(v) => set('weekday', Number(v))}>
                    <SelectTrigger id={ids.id} aria-describedby={ids.describedBy} className="h-11 w-full capitalize">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {weekdays.map((d) => (
                        <SelectItem key={d.value} value={String(d.value)} className="capitalize">
                          {d.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </FormField>
            ) : null}
            <FormField
              id="update-time"
              label={t('admin.backup.time')}
              hint={t('admin.backup.timeHint', { zone: data.timeZone })}
              hintBelow
              error={err('timeLocal')}
            >
              {(ids) => (
                <Input
                  id={ids.id}
                  type="time"
                  step={60}
                  aria-describedby={ids.describedBy}
                  aria-invalid={ids.invalid}
                  value={form.timeLocal}
                  onChange={(e) => set('timeLocal', e.target.value)}
                  className="h-11"
                />
              )}
            </FormField>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-x-4 gap-y-2">
          {data.nextRunAt ? (
            <p className="mr-auto text-sm text-muted-foreground">
              {t('admin.updates.nextRun', { date: when(data.nextRunAt) })}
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
