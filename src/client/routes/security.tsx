import {
  ArrowLeft,
  Desktop,
  DeviceMobile,
  Key,
  Password,
  ShieldCheck,
  ShieldWarning,
  SignOut,
} from '@phosphor-icons/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Me, SessionInfo } from '@shared/auth';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { ChangePasswordForm } from '@/components/auth/change-password-form';
import { ReauthDialog } from '@/components/auth/reauth-dialog';
import { RecoveryCodes } from '@/components/auth/recovery-codes';
import { TwoFactorSetup } from '@/components/auth/two-factor-setup';
import { PageHeader } from '@/components/page-header';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { ME_KEY, SESSIONS_KEY, authApi, errorText, useMe } from '@/lib/auth';
import { ReauthCancelled, useReauth } from '@/lib/use-reauth';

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

export function SecurityPage() {
  const { t } = useTranslation();
  const me = useMe().data;
  if (!me) return null;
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
      <div className="grid gap-4 lg:grid-cols-2 lg:items-start">
        <div className="space-y-4">
          <TwoFactorSection me={me} />
          <Section icon={Password} title={t('auth.ui.changePasswordTitle')}>
            <ChangePasswordForm />
          </Section>
        </div>
        <SessionsSection />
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
  const refreshMe = () => qc.invalidateQueries({ queryKey: ME_KEY });

  const guarded = async (action: () => Promise<void>) => {
    try {
      await run(action);
    } catch (err) {
      if (!(err instanceof ReauthCancelled)) toast.error(errorText(t, err));
    }
  };

  return (
    <Section icon={me.twoFactorEnabled ? ShieldCheck : ShieldWarning} title={t('auth.ui.twoFactorSection')}>
      <ReauthDialog {...dialogProps} />
      {mode === 'setup' ? (
        <TwoFactorSetup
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
                  ? 'rounded-full bg-primary px-3 py-1 text-sm font-medium text-primary-foreground'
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
          <div className="flex flex-wrap gap-3">
            {me.twoFactorEnabled ? (
              <>
                <Button
                  variant="outline"
                  className="h-11"
                  onClick={() =>
                    void guarded(async () => {
                      const res = await authApi.regenerateCodes();
                      setCodes(res.recoveryCodes);
                      setMode('codes');
                    })
                  }
                >
                  <Key aria-hidden className="size-5" />
                  {t('auth.ui.newCodes')}
                </Button>
                {me.role === 'admin' ? null : (
                  <Button
                    variant="outline"
                    className="h-11 text-destructive"
                    onClick={() =>
                      void guarded(async () => {
                        await authApi.disable2fa();
                        await refreshMe();
                        toast.success(t('auth.ui.twoFactorDisabled'));
                      })
                    }
                  >
                    {t('auth.ui.disable2fa')}
                  </Button>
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
        <div className="space-y-3">
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-full" />
        </div>
      ) : sessions.isError ? (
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
                  <Button
                    variant="ghost"
                    className="h-11 shrink-0"
                    aria-label={t('auth.ui.closeSessionOf', { device: device.label })}
                    onClick={() => void revoke(s)}
                  >
                    {t('auth.ui.closeSession')}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <Button
        variant="outline"
        className="h-11"
        disabled={others === 0}
        onClick={() =>
          void authApi
            .logoutOthers()
            .then(() => toast.success(t('auth.ui.othersClosed')))
            .catch((err: unknown) => toast.error(errorText(t, err)))
            .finally(() => void refresh())
        }
      >
        <SignOut aria-hidden className="size-5" />
        {t('auth.ui.logoutOthers')}
      </Button>
    </Section>
  );
}
