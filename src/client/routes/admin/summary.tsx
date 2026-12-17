import {
  ArrowCircleUp,
  Images,
  Lock,
  MapPin,
  ShieldWarning,
  Users,
  Notebook,
  Warning,
  type Icon,
} from '@phosphor-icons/react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { LoadingBlock } from '@/components/loading-skeletons';
import { PageHeader } from '@/components/page-header';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { adminApi, adminKeys, formatBytes } from '@/lib/admin';
import { errorText } from '@/lib/auth';
import { ADMIN_PATH, AdminOnly, BackLink } from './shared';

export function AdminSummaryPage() {
  const { t } = useTranslation();
  return (
    <>
      <BackLink to="/impostazioni">{t('admin.backSettings')}</BackLink>
      <PageHeader title={t('admin.summary.title')}>{t('admin.summary.intro')}</PageHeader>
      <AdminOnly>
        <Summary />
      </AdminOnly>
    </>
  );
}

function Summary() {
  const { t, i18n } = useTranslation();
  const q = useQuery({ queryKey: adminKeys.summary, queryFn: adminApi.summary });
  const grid = 'grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3';
  if (q.isPending) {
    return (
      <LoadingBlock>
        <div className={grid}>
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <Skeleton key={i} className="h-32 rounded-2xl" />
          ))}
        </div>
      </LoadingBlock>
    );
  }
  if (q.isError) return <p>{errorText(t, q.error)}</p>;
  const s = q.data;
  const nf = new Intl.NumberFormat(i18n.resolvedLanguage ?? i18n.language);
  const tiles: { icon: Icon; label: string; value: number; detail: string; to?: string; warn?: boolean }[] = [
    {
      icon: Users,
      label: t('admin.summary.activeUsers'),
      value: s.users.active,
      detail: t('admin.summary.usersDetail', {
        admins: s.users.admins,
        disabled: s.users.disabled,
        pending: s.users.pendingDeletion,
      }),
      to: `${ADMIN_PATH}/utenti`,
    },
    {
      icon: ShieldWarning,
      label: t('admin.summary.without2fa'),
      value: s.users.without2fa,
      detail: t('admin.summary.without2faDetail'),
      to: `${ADMIN_PATH}/utenti`,
      warn: s.users.without2fa > 0,
    },
    {
      icon: MapPin,
      label: t('admin.summary.places'),
      value: s.places.total,
      detail: t('admin.summary.placesDetail', { visited: s.places.visited, trashed: s.places.trashed }),
    },
    {
      icon: Images,
      label: t('admin.summary.photos'),
      value: s.photos.count,
      detail: t('admin.summary.photosDetail', { size: formatBytes(s.photos.bytes, i18n.resolvedLanguage ?? 'it') }),
    },
    {
      icon: Lock,
      label: t('admin.summary.failedLogins'),
      value: s.failedLogins24h,
      detail: t('admin.summary.failedLoginsDetail'),
      to: `${ADMIN_PATH}/registro?esito=denied`,
      warn: s.failedLogins24h > 0,
    },
    {
      icon: Notebook,
      label: t('admin.summary.auditEntries'),
      value: s.auditEntries,
      detail: t('admin.summary.auditEntriesDetail'),
      to: `${ADMIN_PATH}/registro`,
    },
  ];
  return (
    <div className="space-y-3">
      {s.update ? (
        <section
          aria-label={t('admin.summary.updateLabel')}
          className="flex items-start gap-3 rounded-2xl border border-primary/30 bg-accent px-5 py-4"
        >
          <ArrowCircleUp aria-hidden weight="duotone" className="mt-0.5 size-5 shrink-0 text-primary" />
          <div className="min-w-0 space-y-1 text-sm">
            <p>
              <span className="font-medium">{t('admin.summary.updateAvailable', { version: s.update.version })}</span>{' '}
              <a
                href={s.update.url}
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-primary underline underline-offset-4"
              >
                {t('admin.summary.updateNotes')}
                <span className="sr-only">{t('common.newTab')}</span>
              </a>
            </p>
            <p>
              <Link
                to={`${ADMIN_PATH}/aggiornamenti`}
                className="font-medium text-primary underline underline-offset-4"
              >
                {t('admin.summary.updateOpen')}
              </Link>
            </p>
          </div>
        </section>
      ) : null}
      {s.lastBackup && s.lastBackup.status !== 'success' ? (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-2xl border border-destructive/40 bg-destructive/10 px-5 py-4"
        >
          <Warning aria-hidden weight="duotone" className="mt-0.5 size-5 shrink-0 text-destructive" />
          <p className="text-sm">
            <span className="font-medium">
              {t(s.lastBackup.status === 'failed' ? 'admin.summary.backupFailed' : 'admin.summary.copyFailed')}
            </span>{' '}
            <Link to={`${ADMIN_PATH}/backup`} className="font-medium text-primary underline underline-offset-4">
              {t('admin.summary.backupFailedLink')}
            </Link>
          </p>
        </div>
      ) : null}
      <div className={grid}>
        {tiles.map(({ icon: IconCmp, label, value, detail, to, warn }) => {
          const body = (
            <>
              <span className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
                <IconCmp
                  aria-hidden
                  weight="duotone"
                  className={warn ? 'size-5 text-destructive' : 'size-5 text-primary'}
                />
                {label}
              </span>
              <span className="font-heading text-4xl font-semibold tabular-nums">{nf.format(value)}</span>
              <span className="text-sm text-pretty text-muted-foreground">{detail}</span>
            </>
          );
          return to ? (
            <Card key={label} className="p-0">
              <Link
                to={to}
                className="flex h-full flex-col gap-1 rounded-[inherit] px-5 py-4 outline-none hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/60"
              >
                {body}
              </Link>
            </Card>
          ) : (
            <Card key={label} className="gap-1 px-5 py-4">
              {body}
            </Card>
          );
        })}
      </div>
    </div>
  );
}
