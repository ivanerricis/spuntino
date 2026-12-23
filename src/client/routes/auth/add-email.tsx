import { useQueryClient } from '@tanstack/react-query';
import type { AddEmailResponse, Me } from '@shared/auth';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { AuthLayout } from '@/components/auth/auth-layout';
import { ReauthDialog } from '@/components/auth/reauth-dialog';
import { EmailForm } from '@/components/email-form';
import { MailArt } from '@/components/illustrations';
import { Button } from '@/components/ui/button';
import { ME_KEY, authApi, errorText, handleAuthError, signedOut } from '@/lib/auth';
import { RESEND_COOLDOWN_SECONDS, useCooldown } from '@/lib/use-cooldown';
import { ReauthCancelled, useReauth } from '@/lib/use-reauth';

/**
 * Step "add_email": not skippable, the only other way out is signing out.
 * After a link is sent the new state is held here, so the confirmation text stays until "Continua".
 */
export function AddEmailStep({ me }: { me: Me }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { run, dialogProps } = useReauth();
  const [sent, setSent] = useState<{ email: string; me: Me } | null>(null);
  const [typed, setTyped] = useState(me.pendingEmail ?? '');

  const done = (res: AddEmailResponse, email: string) => {
    setTyped(email);
    // Correcting a pending address asks for the password, and the confirmation already moves the account past
    // this step (the screen is gone): save the new state now, there is no "Continua" left to press.
    if (qc.getQueryData<Me | null>(ME_KEY)?.step !== 'add_email') {
      qc.setQueryData(ME_KEY, res.me);
      if (res.outcome === 'sent') toast.success(t('auth.email.sentTo', { email }));
    } else if (res.outcome === 'sent') setSent({ email, me: res.me });
    else qc.setQueryData(ME_KEY, res.me);
  };

  const logout = (
    <Button
      type="button"
      variant="ghost"
      className="h-11 w-full"
      onClick={() =>
        void authApi
          .logout()
          .catch(() => undefined) // signed out locally either way
          .finally(() => signedOut(qc))
      }
    >
      {t('auth.ui.logout')}
    </Button>
  );

  return (
    <AuthLayout art={MailArt} title={t('auth.email.addTitle')} intro={t('auth.email.addIntro')}>
      <ReauthDialog {...dialogProps} />
      {sent ? (
        <SentView
          email={sent.email}
          run={run}
          onWrong={() => setSent(null)}
          onContinue={() => qc.setQueryData(ME_KEY, sent.me)}
          onResent={(res) => done(res, sent.email)}
        />
      ) : (
        <EmailForm
          initial={typed}
          run={run}
          onDone={done}
          actions={(busy) => (
            <Button type="submit" className="h-11 w-full text-base" disabled={busy}>
              {t('auth.email.submit')}
            </Button>
          )}
        />
      )}
      <div className="mt-2">{logout}</div>
    </AuthLayout>
  );
}

function SentView({
  email,
  run,
  onWrong,
  onContinue,
  onResent,
}: {
  email: string;
  run: <T>(action: () => Promise<T>) => Promise<T>;
  onWrong: () => void;
  onContinue: () => void;
  onResent: (res: AddEmailResponse) => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const cooldown = useCooldown(RESEND_COOLDOWN_SECONDS, true);
  const [message, setMessage] = useState<{ text: string; failed: boolean }>();

  const resend = async () => {
    setMessage(undefined);
    try {
      const res = await run(authApi.resendEmail);
      cooldown.start();
      setMessage({ text: t('auth.email.resent'), failed: false });
      onResent(res);
    } catch (err) {
      if (err instanceof ReauthCancelled || handleAuthError(qc, err)) return;
      setMessage({ text: errorText(t, err), failed: true });
      toast.error(errorText(t, err));
    }
  };

  return (
    <div className="space-y-3">
      <p role="status" className="text-center text-pretty break-words">
        {t('auth.email.sentTo', { email })}
      </p>
      <Button type="button" className="h-11 w-full text-base" onClick={onContinue}>
        {t('auth.ui.continue')}
      </Button>
      <Button
        type="button"
        variant="outline"
        className="h-11 w-full"
        disabled={cooldown.left > 0}
        onClick={() => void resend()}
      >
        {cooldown.left > 0 ? t('auth.email.resendIn', { count: cooldown.left }) : t('auth.email.resend')}
      </Button>
      <p
        aria-live="polite"
        className={`min-h-5 text-center text-sm ${message?.failed ? 'text-destructive' : 'text-muted-foreground'}`}
      >
        {message?.text ?? ''}
      </p>
      <Button type="button" variant="ghost" className="h-11 w-full" onClick={onWrong}>
        {t('auth.email.wrong')}
      </Button>
    </div>
  );
}
