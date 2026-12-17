import { SpinnerGap } from '@phosphor-icons/react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { OfflineArt, ServerDownArt } from '@/components/illustrations';
import { ServerUpdatingScreen } from '@/components/server-update';
import { Button } from '@/components/ui/button';
import { useMe } from '@/lib/auth';
import { useOnline } from '@/lib/pwa';
import { useServerUpdateNotice } from '@/lib/server-update';
import { ChangePasswordStep, SetupTwoFactorStep } from '@/routes/auth/first-access';
import { LoginPage } from '@/routes/auth/login';
import { TwoFactorPage } from '@/routes/auth/two-factor';
import { WelcomeStep } from '@/routes/auth/welcome';

/**
 * Shows the app only to a fully signed-in user; otherwise the screen of the current step.
 * The URL stays as it is, so after signing in the user lands where they wanted to go.
 */
export function AuthGate({ children }: { children: ReactNode }) {
  const { t, i18n } = useTranslation();
  const me = useMe();
  const online = useOnline();
  const [notice, setNotice] = useState<string>();
  const navigate = useNavigate();
  const reminded = useRef(false);
  // First access seen in this visit (new password / 2FA setup): when it ends, offer the welcome step once.
  const [welcome, setWelcome] = useState<'no' | 'pending' | 'done'>('no');
  const step = me.data?.step;
  if (welcome === 'no' && (step === 'change_password' || step === 'setup_2fa')) setWelcome('pending');

  // The account language applies on every device (also when the session was already open).
  const locale = me.data?.locale;
  useEffect(() => {
    if (locale && locale !== i18n.resolvedLanguage) void i18n.changeLanguage(locale);
  }, [locale, i18n]);

  // The server hands out the 2FA reminder once (then not for 7 days): show it from that response.
  const remind = me.data?.show2faReminder === true;
  useEffect(() => {
    if (!remind || reminded.current) return;
    reminded.current = true;
    toast(t('auth.ui.reminderTitle'), {
      description: t('auth.ui.reminderText'),
      duration: 12_000,
      action: { label: t('auth.ui.enable2fa'), onClick: () => void navigate('/impostazioni/sicurezza') },
    });
  }, [remind, t, navigate]);

  // Back online after an offline start: try again without waiting for a tap.
  const failed = me.isError;
  const refetch = me.refetch;
  const wasOnline = useRef(online);
  useEffect(() => {
    if (failed && online && !wasOnline.current) void refetch();
    wasOnline.current = online;
  }, [failed, online, refetch]);

  // An announced update in progress: say so, instead of "server unreachable" or a stale page.
  const serverUpdating = useServerUpdateNotice();
  if (serverUpdating) return <ServerUpdatingScreen />;

  if (me.isPending) {
    return (
      <div className="grid min-h-dvh place-items-center" role="status" aria-label={t('auth.ui.loading')}>
        <SpinnerGap aria-hidden className="size-8 animate-spin text-primary motion-reduce:animate-none" />
      </div>
    );
  }
  if (me.isError) {
    // Offline the app shell still opens (service worker), but nothing can be shown without the server.
    return (
      <div className="grid min-h-dvh place-items-center px-4">
        <div className="flex max-w-sm flex-col items-center gap-4 text-center">
          {online ? (
            <>
              <ServerDownArt className="aspect-4/3 w-48" />
              <p role="alert">{t('auth.ui.serverDown')}</p>
            </>
          ) : (
            <div role="alert" className="flex flex-col items-center gap-2">
              <OfflineArt className="aspect-4/3 w-48" />
              <h1 className="font-heading text-xl font-semibold">{t('pwa.offlineTitle')}</h1>
              <p className="text-muted-foreground">{t('pwa.offlineText')}</p>
            </div>
          )}
          <Button className="h-11" onClick={() => void me.refetch()}>
            {t('auth.ui.retry')}
          </Button>
        </div>
      </div>
    );
  }
  if (!me.data) return <LoginPage notice={notice} />;
  switch (me.data.step) {
    case 'totp':
      return <TwoFactorPage onExpired={setNotice} />;
    case 'change_password':
      return <ChangePasswordStep me={me.data} />;
    case 'setup_2fa':
      return <SetupTwoFactorStep />;
    default:
      if (welcome === 'pending') return <WelcomeStep onDone={() => setWelcome('done')} />;
      return children;
  }
}
