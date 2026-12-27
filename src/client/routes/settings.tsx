import {
  Archive,
  ArrowCircleUp,
  CaretRight,
  ChartBar,
  CheckCircle,
  EnvelopeSimple,
  MapTrifold,
  Notebook,
  Users,
  Info,
  PaintBrush,
  ShieldCheck,
  SquaresFour,
  Tag,
  Translate,
  Trash,
  WifiSlash,
  type Icon,
} from '@phosphor-icons/react';
import { useQuery } from '@tanstack/react-query';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import type { VersionInfo } from '@shared/api-types';
import type { Me } from '@shared/auth';
import { InstallCard } from '@/components/install-card';
import { PageHeader } from '@/components/page-header';
import { Card } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { Skeleton } from '@/components/ui/skeleton';
import { LanguageToggle } from '@/components/language-toggle';
import { apiFetch } from '@/lib/api';
import { offlineSupported, useCopySync, useCopyTime, useOffline, useOfflineChoice } from '@/lib/offline';
import { useMe } from '@/lib/auth';
import { docsUrl } from '@/lib/docs';
import { ADMIN_PATH } from '@/routes/admin/shared';

export function SettingsPage() {
  const { t, i18n } = useTranslation();
  const version = useQuery({ queryKey: ['version'], queryFn: () => apiFetch<VersionInfo>('/api/version') });
  const me = useMe();

  return (
    <>
      <PageHeader title={t('pages.settings.title')} />
      <div className="space-y-4">
        <Card className="gap-0 divide-y p-0">
          <SettingsLink
            to="/impostazioni/aspetto"
            icon={PaintBrush}
            title={t('pages.settings.appearance')}
            hint={t('pages.settings.appearanceHint')}
          />
          <SettingsLink
            to="/impostazioni/sicurezza"
            icon={ShieldCheck}
            title={t('pages.settings.security')}
            hint={t('pages.settings.securityHint')}
          />
        </Card>

        <Card className="gap-0 divide-y p-0">
          <SettingsLink
            to="/impostazioni/categorie"
            icon={Tag}
            title={t('pages.settings.categories')}
            hint={t('pages.settings.categoriesHint')}
          />
          <SettingsLink to="/cestino" icon={Trash} title={t('trash.title')} hint={t('pages.settings.trashHint')} />
        </Card>

        <OfflineCard me={me.data} />

        {me.data?.role === 'admin' ? (
          <section aria-labelledby="admin-group" className="space-y-2">
            <h2 id="admin-group" className="px-1 text-sm font-semibold tracking-wide text-muted-foreground uppercase">
              {t('admin.group')}
            </h2>
            <Card className="gap-0 divide-y p-0">
              <SettingsLink
                to={ADMIN_PATH}
                icon={ChartBar}
                title={t('admin.nav.summary')}
                hint={t('admin.nav.summaryHint')}
              />
              <SettingsLink
                to={`${ADMIN_PATH}/utenti`}
                icon={Users}
                title={t('admin.nav.users')}
                hint={t('admin.nav.usersHint')}
              />
              <SettingsLink
                to={`${ADMIN_PATH}/registro`}
                icon={Notebook}
                title={t('admin.nav.audit')}
                hint={t('admin.nav.auditHint')}
              />
              <SettingsLink
                to={`${ADMIN_PATH}/mappe`}
                icon={MapTrifold}
                title={t('admin.nav.maps')}
                hint={t('admin.nav.mapsHint')}
              />
              <SettingsLink
                to={`${ADMIN_PATH}/email`}
                icon={EnvelopeSimple}
                title={t('admin.nav.email')}
                hint={t('admin.nav.emailHint')}
              />
              <SettingsLink
                to={`${ADMIN_PATH}/backup`}
                icon={Archive}
                title={t('admin.nav.backup')}
                hint={t('admin.nav.backupHint')}
              />
              <SettingsLink
                to={`${ADMIN_PATH}/aggiornamenti`}
                icon={ArrowCircleUp}
                title={t('admin.nav.updates')}
                hint={t('admin.nav.updatesHint')}
              />
              <SettingsLink
                to="/impostazioni/categorie-comuni"
                icon={SquaresFour}
                title={t('pages.settings.commonCategories')}
                hint={t('pages.settings.commonCategoriesHint')}
              />
            </Card>
          </section>
        ) : null}

        <Card className="gap-3 px-5 py-4">
          <h2 id="lang-label" className="flex items-center gap-2 font-semibold">
            <Translate aria-hidden weight="duotone" className="size-5 text-primary" />
            {t('pages.settings.language')}
          </h2>
          <LanguageToggle labelledBy="lang-label" />
        </Card>

        <Card className="gap-1 px-5 py-4">
          <h2 className="flex items-center gap-2 font-semibold">
            <Info aria-hidden weight="duotone" className="size-5 text-primary" />
            {t('pages.settings.about')}
          </h2>
          {/* Fixed-height row: loading, success and error states take the same space. */}
          <p className="flex h-6 items-center text-sm text-muted-foreground" data-testid="version">
            {version.isPending ? (
              <Skeleton className="h-4 w-28" />
            ) : version.isLoadingError ? (
              t('pages.settings.versionError')
            ) : (
              <>
                {t('pages.settings.version', { version: version.data.version })}
                {version.data.releaseNotesUrl ? (
                  <>
                    {' · '}
                    <a
                      href={version.data.releaseNotesUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-medium text-primary underline underline-offset-4"
                    >
                      {t('pages.settings.releaseNotes')}
                      <span className="sr-only">{t('common.newTab')}</span>
                    </a>
                  </>
                ) : null}
              </>
            )}
          </p>
          <p className="text-sm">
            <a
              href={docsUrl(i18n.language)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-6 items-center font-medium text-primary underline underline-offset-4"
            >
              {t('pages.settings.guide')}
              <span className="sr-only">{t('common.newTab')}</span>
            </a>
          </p>
        </Card>

        <InstallCard />
      </div>
    </>
  );
}

/** "Leggi senza rete": off until the user switches it on, on this device only. */
function OfflineCard({ me }: { me: Me | null | undefined }) {
  const { t } = useTranslation();
  const id = useId();
  const { on, setOn } = useOfflineChoice(me?.id);
  const { copiedAt } = useOffline();
  const sync = useCopySync(me);
  const copyTime = useCopyTime();
  const supported = offlineSupported();
  return (
    <Card className="gap-3 px-5 py-4">
      <div className="flex items-center justify-between gap-4">
        <h2 className="flex items-center gap-2 font-semibold">
          <WifiSlash aria-hidden weight="duotone" className="size-5 text-primary" />
          <label htmlFor={id}>{t('offline.option')}</label>
        </h2>
        <Switch
          id={id}
          aria-describedby={`${id}-hint`}
          checked={on && supported}
          disabled={!supported || !me}
          onCheckedChange={setOn}
        />
      </div>
      <p id={`${id}-hint`} className="text-sm text-pretty text-muted-foreground">
        {t(supported ? 'offline.optionHint' : 'offline.unsupported')}
      </p>
      {on && supported ? (
        <p
          role="status"
          className="flex min-h-11 items-center gap-2 rounded-xl bg-accent px-3 py-2 text-sm font-medium text-accent-foreground"
        >
          {copiedAt && !(sync.isFetching && sync.isPending) ? (
            <>
              <CheckCircle aria-hidden weight="duotone" className="size-5 shrink-0 text-primary" />
              {t('offline.ready', { when: copyTime(copiedAt) })}
            </>
          ) : sync.isError ? (
            t('offline.failed')
          ) : (
            t('offline.preparing')
          )}
        </p>
      ) : null}
    </Card>
  );
}

function SettingsLink({ to, icon: IconCmp, title, hint }: { to: string; icon: Icon; title: string; hint: string }) {
  return (
    <Link
      to={to}
      className="flex min-h-16 items-center gap-4 px-5 py-3 outline-none first:rounded-t-[inherit] last:rounded-b-[inherit] hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/60"
    >
      <span className="grid size-10 shrink-0 place-items-center rounded-full bg-accent text-primary">
        <IconCmp aria-hidden weight="duotone" className="size-6" />
      </span>
      <span className="flex-1">
        <span className="block font-semibold">{title}</span>
        <span className="block text-sm text-muted-foreground">{hint}</span>
      </span>
      <CaretRight aria-hidden className="size-5 text-muted-foreground" />
    </Link>
  );
}
