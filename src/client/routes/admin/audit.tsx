import { useInfiniteQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import type { AuditEntryDto } from '@shared/admin';
import { LoadingBlock } from '@/components/loading-skeletons';
import { PageHeader } from '@/components/page-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { adminApi, adminKeys, useDateFormat } from '@/lib/admin';
import { errorText } from '@/lib/auth';
import { useDebounced } from '@/lib/use-debounced';
import { AdminOnly, BackLink } from './shared';

const GROUPS = ['auth', 'user', 'places', 'maps', 'email', 'category', 'backup', 'update', 'overture'] as const;
const RESULTS = ['ok', 'denied', 'error'] as const;
const ANY = 'any';

export function AdminAuditPage() {
  const { t } = useTranslation();
  return (
    <>
      <BackLink to="/impostazioni">{t('admin.backSettings')}</BackLink>
      <PageHeader title={t('admin.audit.title')}>{t('admin.audit.intro')}</PageHeader>
      <AdminOnly>
        <Audit />
      </AdminOnly>
    </>
  );
}

function Audit() {
  const { t } = useTranslation();
  const userId = useId();
  const [params, setParams] = useSearchParams();
  const [user, setUser] = useState(params.get('utente') ?? '');
  const group = params.get('tipo') ?? ANY;
  const result = params.get('esito') ?? ANY;
  const debouncedUser = useDebounced(user.trim().toLowerCase(), 300);
  const filters = {
    ...(debouncedUser ? { user: debouncedUser } : {}),
    ...(group !== ANY ? { action: `${group}.` } : {}),
    ...(result !== ANY ? { result: result as (typeof RESULTS)[number] } : {}),
  };
  const setParam = (key: string, value: string) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value === ANY || !value) next.delete(key);
        else next.set(key, value);
        return next;
      },
      { replace: true },
    );

  const log = useInfiniteQuery({
    queryKey: adminKeys.audit(filters),
    queryFn: ({ pageParam }) => adminApi.audit({ ...filters, ...(pageParam ? { before: pageParam } : {}) }),
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const entries = log.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)] sm:items-end">
        <div className="space-y-2">
          <label htmlFor={userId} className="block text-base font-medium">
            {t('admin.audit.filterUser')}
          </label>
          <Input
            id={userId}
            type="search"
            value={user}
            onChange={(e) => {
              setUser(e.target.value);
              setParam('utente', e.target.value.trim());
            }}
            placeholder={t('admin.audit.filterUserPlaceholder')}
            autoCapitalize="none"
            autoComplete="off"
            spellCheck={false}
            className="h-11"
          />
        </div>
        <FilterSelect
          label={t('admin.audit.filterAction')}
          value={group}
          onChange={(v) => setParam('tipo', v)}
          options={GROUPS.map((g) => ({ value: g, label: t(`admin.audit.groups.${g}`) }))}
        />
        <FilterSelect
          label={t('admin.audit.filterResult')}
          value={result}
          onChange={(v) => setParam('esito', v)}
          options={RESULTS.map((r) => ({ value: r, label: t(`admin.audit.result.${r}`) }))}
        />
      </div>

      {log.isPending ? (
        <LoadingBlock>
          <Card className="gap-0 divide-y p-0">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="space-y-2 px-5 py-3">
                <Skeleton className="h-5 w-48" />
                <Skeleton className="h-4 w-72" />
              </div>
            ))}
          </Card>
        </LoadingBlock>
      ) : log.isLoadingError ? (
        <p>{errorText(t, log.error)}</p>
      ) : entries.length === 0 ? (
        <p className="py-6 text-center text-muted-foreground">{t('admin.audit.empty')}</p>
      ) : (
        <>
          <Card className="gap-0 p-0">
            <ol className="divide-y" aria-label={t('admin.audit.title')}>
              {entries.map((e) => (
                <AuditRow key={e.id} entry={e} />
              ))}
            </ol>
          </Card>
          {log.isFetchNextPageError ? (
            <p role="alert" className="text-center text-destructive">
              {errorText(t, log.error)}
            </p>
          ) : null}
          {log.hasNextPage ? (
            <Button
              variant="outline"
              className="h-11 w-full sm:w-auto"
              disabled={log.isFetchingNextPage}
              onClick={() => void log.fetchNextPage()}
            >
              {t('admin.audit.more')}
            </Button>
          ) : null}
        </>
      )}
    </div>
  );
}

function FilterSelect({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
}) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <div className="space-y-2">
      <span id={id} className="block text-base font-medium">
        {label}
      </span>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger className="h-11 w-full" aria-labelledby={id}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ANY}>{t('admin.audit.any')}</SelectItem>
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

/** Small metadata values only (strings, numbers, booleans, short lists): never nested objects. */
function metadataText(m: Record<string, unknown> | null): string {
  if (!m) return '';
  return Object.entries(m)
    .filter(([, v]) => ['string', 'number', 'boolean'].includes(typeof v) || Array.isArray(v))
    .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : String(v)}`)
    .join(' · ');
}

function AuditRow({ entry: e }: { entry: AuditEntryDto }) {
  const { t } = useTranslation();
  const when = useDateFormat({ dateStyle: 'short', timeStyle: 'medium' });
  const meta = metadataText(e.metadata);
  return (
    <li className="space-y-1 px-5 py-3">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="font-semibold">{t(`admin.audit.actions.${e.action}`, { defaultValue: e.action })}</span>
        {e.result !== 'ok' ? (
          <Badge variant={e.result === 'denied' ? 'destructive' : 'secondary'}>
            {t(`admin.audit.result.${e.result}`)}
          </Badge>
        ) : null}
      </p>
      <p className="text-sm break-words text-muted-foreground">
        <time dateTime={e.at}>{when(e.at)}</time> · {e.actor ? `@${e.actor.username}` : t('admin.audit.system')}
        {e.targetLabel && e.targetLabel !== e.actor?.username
          ? ` ${t('admin.audit.on', { target: `@${e.targetLabel}` })}`
          : ''}
        {e.ipPrefix ? ` · ${t('admin.audit.ip', { ip: e.ipPrefix })}` : ''}
      </p>
      {meta ? <p className="font-mono text-xs break-words text-muted-foreground">{meta}</p> : null}
    </li>
  );
}
