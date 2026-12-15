import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { AuthLayout } from '@/components/auth/auth-layout';
import { OtpField, type OtpFieldHandle } from '@/components/auth/otp-field';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ApiRequestError } from '@/lib/api';
import { applyAuthState, authApi, errorText, signedOut } from '@/lib/auth';

/** Second login step. The code submits by itself; recovery codes have their own small form. */
export function TwoFactorPage({ onExpired }: { onExpired: (message: string) => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [mode, setMode] = useState<'code' | 'recovery'>('code');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const otp = useRef<OtpFieldHandle>(null);

  const send = async (body: { code: string } | { recoveryCode: string }) => {
    setBusy(true);
    setError(undefined);
    try {
      applyAuthState(qc, await authApi.twoFactor(body));
    } catch (err) {
      if (err instanceof ApiRequestError && err.code === 'auth.challenge_expired') {
        onExpired(errorText(t, err));
        signedOut(qc);
        return;
      }
      setError(errorText(t, err));
      otp.current?.reset();
    } finally {
      setBusy(false);
    }
  };

  const cancel = () => {
    void authApi
      .logout()
      .catch(() => undefined)
      .finally(() => signedOut(qc));
  };

  return (
    <AuthLayout
      title={t('auth.ui.twoFactorTitle')}
      intro={mode === 'code' ? t('auth.ui.twoFactorIntro') : t('auth.ui.recoveryIntro')}
    >
      {mode === 'code' ? (
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            const code = String(new FormData(e.currentTarget).get('code') ?? '').replace(/\D/g, '');
            if (code.length === 6) void send({ code });
            else setError(t('auth.errors.totp_format'));
          }}
        >
          <OtpField
            ref={otp}
            id="login-otp"
            label={t('auth.ui.codeLabel')}
            hint={t('auth.ui.codeHint')}
            error={error}
            autoFocus
            onComplete={(code) => void send({ code })}
          />
          <Button type="submit" className="h-11 w-full text-base" disabled={busy}>
            {t('auth.ui.verify')}
          </Button>
        </form>
      ) : (
        <RecoveryForm busy={busy} error={error} onSubmit={(recoveryCode) => void send({ recoveryCode })} />
      )}
      <div className="mt-4 flex flex-col gap-1">
        <Button
          type="button"
          variant="link"
          className="h-11"
          onClick={() => {
            setError(undefined);
            setMode(mode === 'code' ? 'recovery' : 'code');
          }}
        >
          {mode === 'code' ? t('auth.ui.useRecovery') : t('auth.ui.useCode')}
        </Button>
        <Button type="button" variant="ghost" className="h-11" onClick={cancel}>
          {t('auth.ui.backToLogin')}
        </Button>
      </div>
    </AuthLayout>
  );
}

function RecoveryForm({
  busy,
  error,
  onSubmit,
}: {
  busy: boolean;
  error?: string | undefined;
  onSubmit: (code: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <form
      className="space-y-4"
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        onSubmit(String(new FormData(e.currentTarget).get('recoveryCode') ?? ''));
      }}
    >
      <div className="space-y-2">
        <Label htmlFor="recovery-code" className="text-base">
          {t('auth.ui.recoveryLabel')}
        </Label>
        <Input
          id="recovery-code"
          name="recoveryCode"
          type="text"
          autoComplete="off"
          autoCapitalize="characters"
          autoCorrect="off"
          spellCheck={false}
          required
          autoFocus
          placeholder="XXXXX-XXXXX"
          aria-describedby="recovery-error"
          className="h-12 text-center font-mono text-lg tracking-widest uppercase"
        />
      </div>
      <p id="recovery-error" role="alert" className="h-5 truncate text-sm text-destructive">
        {error ?? ''}
      </p>
      <Button type="submit" className="h-11 w-full text-base" disabled={busy}>
        {t('auth.ui.verify')}
      </Button>
    </form>
  );
}
