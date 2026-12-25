import {
  ArrowLeft,
  Desktop,
  Devices,
  DeviceMobile,
  Key,
  Password,
  ShieldCheck,
  ShieldWarning,
  SignOut,
  Warning,
} from '@phosphor-icons/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { RECOVERY_CODES_LOW, RECOVERY_CODE_COUNT, type Me, type SessionInfo } from '@shared/auth';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Navigate, NavLink, useParams } from 'react-router';
import { toast } from 'sonner';
import { ChangePasswordForm } from '@/components/auth/change-password-form';
import { ReauthDialog } from '@/components/auth/reauth-dialog';
import { RecoveryCodes } from '@/components/auth/recovery-codes';
import { TwoFactorSetup } from '@/components/auth/two-factor-setup';
import { PageHeader } from '@/components/page-header';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { RowsSkeleton } from '@/components/loading-skeletons';
import { ME_KEY, SESSIONS_KEY, authApi, errorText, useMe } from '@/lib/auth';
import { ReauthCancelled, useReauth } from '@/lib/use-reauth';
import { cn } from '@/lib/utils';

function Section({ icon: IconCmp, title, children }: { icon: typeof Key; title: string; children: ReactNode }) {
  return (
    <Card className="gap-4 px-5 py-5">
      <h2 className="flex items-center gap-2 text-lg font-semibold">
        <IconCmp aria-hidden weight="duotone" className="size-6 text-primary" />
        {title}
      </h2>
      {children}
    </Card>
  );
}

/** A step before an action that cannot be taken back. The focus goes back to the trigger on closing. */
function Confirm({
  trigger,
  title,
  text,
  action,
  onConfirm,
}: {
  trigger: ReactNode;
  title: string;
  text: string;
  action: string;
  onConfirm: () => void;
}) {
  const { t } = useTranslation();
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>{trigger}</AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{text}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className="h-11">{t('auth.ui.cancel')}</AlertDialogCancel>
          <AlertDialogAction className="h-11" onClick={onConfirm}>
            {action}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

const SECURITY_SECTIONS = [
  { slug: '2fa', labelKey: 'auth.ui.menu2fa', icon: ShieldCheck },
  { slug: 'password', labelKey: 'auth.ui.menuPassword', icon: Password },
  { slug: 'dispositivi', labelKey: 'auth.ui.menuDevices', icon: Devices },
] as const;
type SecuritySlug = (typeof SECURITY_SECTIONS)[number]['slug'];

/**
 * Security, one section at a time: a small side menu (a row of tabs on phones) with
 * 2FA, Password and Devices. Each section has its own URL (/impostazioni/sicurezza/<section>).
 */
export function SecurityPage() {
  const { t } = useTranslation();
  const { section } = useParams();
  const me = useMe().data;
  if (!me) return null;
  const current = SECURITY_SECTIONS.find((s) => s.slug === section);
  if (!current) return <Navigate to="/impostazioni/sicurezza/2fa" replace />;
  const slug: SecuritySlug = current.slug;
  return (
    <>
      <Link
        to="/impostazioni"
        className="mb-2 inline-flex min-h-11 items-center gap-1 rounded-lg text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/60"
      >
        <ArrowLeft aria-hidden className="size-5" />
        {t('pages.settings.title')}
      </Link>
      <PageHeader title={t('auth.ui.securityTitle')}>{t('auth.ui.securityIntro')}</PageHeader>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-[13rem_minmax(0,1fr)] md:items-start md:gap-6">
        <nav aria-label={t('auth.ui.securityMenu')} className="md:sticky md:top-6">
          <ul className="flex gap-1 overflow-x-auto rounded-2xl bg-muted p-1 md:flex-col md:bg-transparent md:p-0">
            {SECURITY_SECTIONS.map(({ slug: s, labelKey, icon: IconCmp }) => (
              <li key={s} className="flex-1 md:flex-none">
                <NavLink
                  to={`/impostazioni/sicurezza/${s}`}
                  replace
                  className={({ isActive }) =>
                    cn(
                      'flex min-h-11 items-center justify-center gap-2 rounded-xl px-3 font-medium whitespace-nowrap outline-none focus-visible:ring-3 focus-visible:ring-ring/60 md:justify-start',
                      isActive
                        ? 'bg-card text-foreground shadow-sm md:bg-accent md:shadow-none'
                        : 'text-muted-foreground hover:text-foreground md:hover:bg-accent/60',
                    )
                  }
                >
                  {({ isActive }) => (
                    <>
                      <IconCmp
                        aria-hidden
                        weight={isActive ? 'fill' : 'duotone'}
                        className={cn('size-5 max-md:hidden', isActive && 'text-primary')}
                      />
                      {t(labelKey)}
                    </>
                  )}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
        <div className="min-w-0">
          {slug === '2fa' ? <TwoFactorSection me={me} /> : null}
          {slug === 'password' ? (
            <Section icon={Password} title={t('auth.ui.changePasswordTitle')}>
              <div className="max-w-md">
                <ChangePasswordForm />
              </div>
            </Section>
          ) : null}
          {slug === 'dispositivi' ? <SessionsSection /> : null}
        </div>
      </div>
    </>
  );
}

function TwoFactorSection({ me }: { me: Me }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { run, dialogProps } = useReauth();
  const [mode, setMode] = useState<'idle' | 'setup' | 'codes'>('idle');
  const [codes, setCodes] = useState<string[]>([]);
  const [confirmPhone, setConfirmPhone] = useState(false);
  const refreshMe = () => qc.invalidateQueries({ queryKey: ME_KEY });

  const guarded = async (action: () => Promise<void>) => {
    try {
      await run(action);
    } catch (err) {
      if (!(err instanceof ReauthCancelled)) toast.error(errorText(t, err));
    }
  };

  // Closing the password dialog leaves the setup, instead of showing it as an error.
  const runSetup = async <T,>(action: () => Promise<T>): Promise<T> => {
    try {
      return await run(action);
    } catch (err) {
      if (err instanceof ReauthCancelled) setMode('idle');
      throw err;
    }
  };

  return (
    <Section icon={me.twoFactorEnabled ? ShieldCheck : ShieldWarning} title={t('auth.ui.twoFactorSection')}>
      <ReauthDialog {...dialogProps} />
      <AlertDialog open={confirmPhone} onOpenChange={setConfirmPhone}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('auth.ui.changePhoneTitle')}</AlertDialogTitle>
            <AlertDialogDescription>{t('auth.ui.changePhoneText')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="h-11">{t('auth.ui.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              className="h-11"
              onClick={() =>
                void guarded(async () => {
                  await authApi.replace2fa();
                  // The account is now at the setup step: AuthGate shows it.
                  await refreshMe();
                })
              }
            >
              {t('auth.ui.changePhoneConfirm')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {mode === 'setup' ? (
        <TwoFactorSetup
          run={runSetup}
          onDone={() => {
            setMode('idle');
            void refreshMe();
            toast.success(t('auth.ui.twoFactorEnabled'));
          }}
          onCancel={() => setMode('idle')}
        />
      ) : mode === 'codes' ? (
        <RecoveryCodes codes={codes} onDone={() => setMode('idle')} doneLabel={t('auth.ui.done')} />
      ) : (
        <>
          <p className="flex items-center gap-2">
            <span
              className={
                me.twoFactorEnabled
                  ? 'rounded-full bg-primary-fill px-3 py-1 text-sm font-medium text-primary-foreground'
                  : 'rounded-full border px-3 py-1 text-sm font-medium'
              }
            >
              {me.twoFactorEnabled ? t('auth.ui.statusOn') : t('auth.ui.statusOff')}
            </span>
          </p>
          <p className="text-pretty text-muted-foreground">
            {me.twoFactorEnabled
              ? me.role === 'admin'
                ? t('auth.ui.twoFactorOnAdmin')
                : t('auth.ui.twoFactorOn')
              : t('auth.ui.twoFactorOff')}
          </p>
          {me.recoveryCodesLeft === undefined ? null : (
            <div className="space-y-2">
              <p className="font-medium">
                {t('auth.ui.codesLeft', { left: me.recoveryCodesLeft, total: RECOVERY_CODE_COUNT })}
              </p>
              {me.recoveryCodesLeft <= RECOVERY_CODES_LOW ? (
                <p className="flex items-start gap-2 rounded-xl border border-destructive/40 px-4 py-3 text-sm text-destructive">
                  <Warning aria-hidden weight="fill" className="size-5 shrink-0" />
                  {t('auth.ui.codesLow')}
                </p>
              ) : null}
            </div>
          )}
          <div className="flex flex-wrap gap-3">
            {me.twoFactorEnabled ? (
              <>
                <Button variant="outline" className="h-11" onClick={() => setConfirmPhone(true)}>
                  <DeviceMobile aria-hidden className="size-5" />
                  {t('auth.ui.changePhone')}
                </Button>
                <Confirm
                  title={t('auth.ui.newCodesTitle')}
                  text={t('auth.ui.newCodesText')}
                  action={t('auth.ui.newCodesConfirm')}
                  onConfirm={() =>
                    void guarded(async () => {
                      const res = await authApi.regenerateCodes();
                      setCodes(res.recoveryCodes);
                      setMode('codes');
                      await refreshMe();
                    })
                  }
                  trigger={
                    <Button variant="outline" className="h-11">
                      <Key aria-hidden className="size-5" />
                      {t('auth.ui.newCodes')}
                    </Button>
                  }
                />
                {me.role === 'admin' ? null : (
                  <Confirm
                    title={t('auth.ui.disable2faTitle')}
                    text={t('auth.ui.disable2faText')}
                    action={t('auth.ui.disable2faConfirm')}
                    onConfirm={() =>
                      void guarded(async () => {
                        await authApi.disable2fa();
                        await refreshMe();
                        toast.success(t('auth.ui.twoFactorDisabled'));
                      })
                    }
                    trigger={
                      <Button variant="outline" className="h-11 text-destructive">
                        {t('auth.ui.disable2fa')}
                      </Button>
                    }
                  />
                )}
              </>
            ) : (
              <Button className="h-11" onClick={() => setMode('setup')}>
                <ShieldCheck aria-hidden className="size-5" />
                {t('auth.ui.enable2fa')}
              </Button>
            )}
          </div>
        </>
      )}
    </Section>
  );
}

/** "Firefox · Windows" from the stored user agent; nothing fancier (no UA library). */
function deviceName(ua: string | null, unknown: string): { label: string; mobile: boolean } {
  if (!ua) return { label: unknown, mobile: false };
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /Firefox\//.test(ua)
      ? 'Firefox'
      : /Chrome\//.test(ua)
        ? 'Chrome'
        : /Safari\//.test(ua)
          ? 'Safari'
          : null;
  const os = /Android/.test(ua)
    ? 'Android'
    : /iPhone|iPad|iPod/.test(ua)
      ? 'iOS'
      : /Windows/.test(ua)
        ? 'Windows'
        : /Mac OS X/.test(ua)
          ? 'macOS'
          : /Linux/.test(ua)
            ? 'Linux'
            : null;
  const label = [browser, os].filter(Boolean).join(' · ') || unknown;
  return { label, mobile: /Mobi|Android|iPhone|iPad/.test(ua) };
}

function useRelativeTime() {
  const { i18n } = useTranslation();
  const rtf = new Intl.RelativeTimeFormat(i18n.resolvedLanguage, { numeric: 'auto' });
  return (iso: string) => {
    const diff = (new Date(iso).getTime() - Date.now()) / 1000;
    const steps: [Intl.RelativeTimeFormatUnit, number][] = [
      ['second', 60],
      ['minute', 60],
      ['hour', 24],
      ['day', 30],
      ['month', 12],
    ];
    let value = diff;
    for (const [unit, size] of steps) {
      if (Math.abs(value) < size) return rtf.format(Math.round(value), unit);
      value /= size;
    }
    return rtf.format(Math.round(value), 'year');
  };
}

function SessionsSection() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const sessions = useQuery({ queryKey: SESSIONS_KEY, queryFn: authApi.sessions });
  const relative = useRelativeTime();
  const refresh = () => qc.invalidateQueries({ queryKey: SESSIONS_KEY });

  const revoke = async (s: SessionInfo) => {
    try {
      await authApi.revokeSession(s.id);
      toast.success(t('auth.ui.sessionClosed'));
    } catch (err) {
      toast.error(errorText(t, err));
    }
    void refresh();
  };
  const others = sessions.data?.sessions.filter((s) => !s.current).length ?? 0;

  return (
    <Section icon={Desktop} title={t('auth.ui.sessionsTitle')}>
      <p className="text-pretty text-muted-foreground">{t('auth.ui.sessionsIntro')}</p>
      {sessions.isPending ? (
        <RowsSkeleton rows={2} />
      ) : sessions.isLoadingError ? (
        <p role="alert" className="text-destructive">
          {errorText(t, sessions.error)}
        </p>
      ) : (
        <ul className="divide-y rounded-2xl border">
          {sessions.data.sessions.map((s) => {
            const device = deviceName(s.userAgent, t('auth.ui.unknownDevice'));
            const DeviceIcon = device.mobile ? DeviceMobile : Desktop;
            return (
              <li key={s.id} className="flex items-center gap-3 px-4 py-3">
                <DeviceIcon aria-hidden weight="duotone" className="size-7 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 font-medium">
                    {device.label}
                    {s.current ? (
                      <span className="rounded-full bg-accent px-2 py-0.5 text-xs text-accent-foreground">
                        {t('auth.ui.thisDevice')}
                      </span>
                    ) : null}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {t('auth.ui.lastSeen', { when: relative(s.lastSeenAt) })}
                    {s.ipPrefix ? ` · ${s.ipPrefix}` : ''}
                  </p>
                </div>
                {s.current ? null : (
                  <Confirm
                    title={t('auth.ui.closeSessionTitle', { device: device.label })}
                    text={t('auth.ui.closeSessionText')}
                    action={t('auth.ui.closeSessionConfirm')}
                    onConfirm={() => void revoke(s)}
                    trigger={
                      <Button
                        variant="ghost"
                        className="h-11 shrink-0"
                        aria-label={t('auth.ui.closeSessionOf', { device: device.label })}
                      >
                        {t('auth.ui.closeSession')}
                      </Button>
                    }
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
      <Confirm
        title={t('auth.ui.logoutOthersTitle')}
        text={t('auth.ui.logoutOthersText')}
        action={t('auth.ui.logoutOthersConfirm')}
        onConfirm={() =>
          void authApi
            .logoutOthers()
            .then(() => toast.success(t('auth.ui.othersClosed')))
            .catch((err: unknown) => toast.error(errorText(t, err)))
            .finally(() => void refresh())
        }
        trigger={
          <Button variant="outline" className="h-11" disabled={others === 0}>
            <SignOut aria-hidden className="size-5" />
            {t('auth.ui.logoutOthers')}
          </Button>
        }
      />
    </Section>
  );
}
