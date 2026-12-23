import { ArrowsClockwise, CheckCircle, Clock, DownloadSimple, WarningCircle } from '@phosphor-icons/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import {
  ITALIAN_REGIONS,
  OVERTURE_ERROR_CODES,
  regionNameKey,
  type OvertureRegionDto,
  type OvertureRegionStatus,
  type OvertureStatusDto,
  type RegionCode,
} from '@shared/overture';
import { ReauthDialog } from '@/components/auth/reauth-dialog';
import { LoadingBlock } from '@/components/loading-skeletons';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { adminApi, adminKeys, useDateFormat } from '@/lib/admin';
import { errorText } from '@/lib/auth';
import { ReauthCancelled, useReauth } from '@/lib/use-reauth';

const POLL_MS = 3000;
const busy = (r: OvertureRegionDto) => r.status === 'pending' || r.status === 'importing';

const STATUS_ICON: Record<OvertureRegionStatus, ReactNode> = {
  pending: <Clock aria-hidden weight="bold" />,
  importing: <DownloadSimple aria-hidden weight="bold" />,
  ok: <CheckCircle aria-hidden weight="bold" />,
  failed: <WarningCircle aria-hidden weight="bold" />,
};

export function OvertureCard() {
  const { t } = useTranslation();
  const q = useQuery({
    queryKey: adminKeys.overture,
    queryFn: adminApi.overture,
    // Keep looking while the server downloads: stop as soon as nothing is waiting.
    refetchInterval: (query) => (query.state.data?.regions.some(busy) ? POLL_MS : false),
  });
  return (
    <Card role="region" className="mt-6 px-5 py-5" aria-labelledby="overture-title">
      <h2 id="overture-title" className="text-lg font-semibold">
        {t('admin.overture.title')}
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">{t('admin.overture.intro')}</p>
      {q.isPending ? (
        <LoadingBlock>
          <Skeleton className="mt-4 h-64 rounded-2xl" />
        </LoadingBlock>
      ) : q.isLoadingError ? (
        <p className="mt-4">{errorText(t, q.error)}</p>
      ) : (
        <OvertureBody data={q.data} />
      )}
      <p className="mt-4 text-xs text-muted-foreground">{t('admin.overture.attribution')}</p>
    </Card>
  );
}

function OvertureBody({ data }: { data: OvertureStatusDto }) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const { run, dialogProps } = useReauth();
  const saved = data.regions.map((r) => r.code);
  // null: nothing edited yet, the boxes follow the saved regions.
  const [edited, setEdited] = useState<RegionCode[] | null>(null);
  const picked = edited ?? saved;
  const nf = new Intl.NumberFormat(i18n.resolvedLanguage ?? i18n.language);
  // The release is a calendar day (2026-12-16.0): format it as UTC so no time zone moves it.
  const day = useDateFormat({ dateStyle: 'long', timeZone: 'UTC' });
  const releaseDay = (release: string) => day(`${release.slice(0, 10)}T00:00:00Z`);

  const onDone = (next: OvertureStatusDto) => qc.setQueryData(adminKeys.overture, next);
  const onError = (err: unknown) => {
    if (!(err instanceof ReauthCancelled)) toast.error(errorText(t, err));
  };
  const save = useMutation({
    mutationFn: (regions: RegionCode[]) => run(() => adminApi.saveOvertureRegions({ regions })),
    onSuccess: (next) => {
      onDone(next);
      setEdited(null);
      toast.success(t('admin.overture.saved'));
    },
    onError,
  });
  const refresh = useMutation({
    mutationFn: () => run(() => adminApi.refreshOverture()),
    onSuccess: (next) => {
      onDone(next);
      toast.success(t('admin.overture.refreshStarted'));
    },
    onError,
  });

  const toggle = (code: RegionCode, on: boolean) =>
    setEdited((e) => {
      const p = e ?? saved;
      return on ? [...p, code] : p.filter((c) => c !== code);
    });
  const dirty = picked.length !== saved.length || picked.some((c) => !saved.includes(c));
  const nameOf = (code: RegionCode) => t(regionNameKey(code));

  const working = data.regions.filter(busy).length;
  const failed = data.regions.filter((r) => r.status === 'failed').length;
  // A polite live region: the text changes as the downloads move on.
  const summary = working
    ? t('admin.overture.summaryWorking', { count: working })
    : failed
      ? t('admin.overture.summaryFailed', { count: failed })
      : data.regions.length
        ? t('admin.overture.summaryOk')
        : t('admin.overture.summaryOff');

  // Order of the list is the regions' alphabetical order, not the order of picking.
  const rows = ITALIAN_REGIONS.map((r) => data.regions.find((x) => x.code === r.code)).filter(
    (r): r is OvertureRegionDto => r !== undefined,
  );

  return (
    <div className="mt-4 space-y-4">
      <fieldset className="space-y-1">
        <legend className="mb-1 font-medium">{t('admin.overture.regionsLegend')}</legend>
        <ul className="grid gap-x-4 sm:grid-cols-2">
          {ITALIAN_REGIONS.map((r) => (
            <li key={r.code}>
              <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-1">
                <input
                  type="checkbox"
                  className="size-5 shrink-0 accent-primary"
                  checked={picked.includes(r.code)}
                  onChange={(e) => toggle(r.code, e.target.checked)}
                />
                <span>{nameOf(r.code)}</span>
              </label>
            </li>
          ))}
        </ul>
      </fieldset>

      <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
        <Button
          type="button"
          variant="outline"
          className="h-11"
          disabled={refresh.isPending || save.isPending || dirty || saved.length === 0}
          onClick={() => refresh.mutate()}
        >
          <ArrowsClockwise aria-hidden className="size-5" />
          {t('admin.overture.refresh')}
        </Button>
        <Button
          type="button"
          className="h-11"
          disabled={save.isPending || refresh.isPending || !dirty}
          onClick={() => save.mutate(picked)}
        >
          {t('admin.overture.save')}
        </Button>
      </div>

      <p role="status" className="text-sm font-medium">
        {summary}
      </p>
      {data.latestRelease ? (
        <p className="text-sm text-muted-foreground">
          {t('admin.overture.latest', { date: releaseDay(data.latestRelease) })}
        </p>
      ) : null}

      {rows.length ? (
        <ul className="divide-y rounded-xl border" aria-label={t('admin.overture.listLabel')}>
          {rows.map((r) => (
            <li key={r.code} className="space-y-1 px-3 py-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium">{nameOf(r.code)}</span>
                <Badge variant={r.status === 'failed' ? 'destructive' : r.status === 'ok' ? 'default' : 'secondary'}>
                  {STATUS_ICON[r.status]}
                  {t(`admin.overture.status.${r.status}`)}
                </Badge>
              </div>
              {r.release ? (
                <p className="text-sm text-muted-foreground">
                  {t('admin.overture.venues', { count: r.count, formatted: nf.format(r.count) })} ·{' '}
                  {t('admin.overture.dataOf', { date: releaseDay(r.release) })}
                </p>
              ) : null}
              {r.status === 'failed' ? (
                <p className="text-sm text-destructive">
                  {t(`admin.overture.errors.${r.errorCode ?? OVERTURE_ERROR_CODES[5]}`)}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      <ReauthDialog {...dialogProps} />
    </div>
  );
}
