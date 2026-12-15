import { ArrowSquareOut } from '@phosphor-icons/react';
import { useQuery } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { authApi, errorText } from '@/lib/auth';
import { CopyButton } from './copy-button';
import { OtpField, type OtpFieldHandle } from './otp-field';
import { RecoveryCodes } from './recovery-codes';

/**
 * Enable 2FA: QR (or key, or a direct link on the same phone) → first code → recovery codes.
 * The codes stay on screen until the user says they saved them: only then `onDone` runs, even though
 * the server already considers the step done.
 */
export function TwoFactorSetup({ onDone, onCancel }: { onDone: () => void; onCancel?: () => void }) {
  const { t } = useTranslation();
  // POST through useQuery: one request even when React mounts twice, never refetched behind the user's back.
  const setup = useQuery({
    queryKey: ['auth', '2fa-setup'],
    queryFn: authApi.setup2fa,
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const [codes, setCodes] = useState<string[] | null>(null);
  const [error, setError] = useState<string>();
  const busy = useRef(false);
  const otp = useRef<OtpFieldHandle>(null);

  if (codes) {
    return (
      <div className="space-y-4">
        <h2 className="font-heading text-xl font-semibold">{t('auth.ui.codesTitle')}</h2>
        <RecoveryCodes codes={codes} onDone={onDone} doneLabel={t('auth.ui.continue')} />
      </div>
    );
  }

  const confirm = async (code: string) => {
    if (busy.current) return;
    busy.current = true;
    setError(undefined);
    try {
      const res = await authApi.confirm2fa(code);
      setCodes(res.recoveryCodes);
    } catch (err) {
      setError(errorText(t, err));
      otp.current?.reset();
    } finally {
      busy.current = false;
    }
  };

  return (
    <div className="space-y-6">
      <ol className="list-decimal space-y-2 ps-5 text-pretty marker:font-semibold marker:text-primary">
        <li>{t('auth.ui.setupStep1')}</li>
        <li>{t('auth.ui.setupStep2')}</li>
        <li>{t('auth.ui.setupStep3')}</li>
      </ol>

      <div className="flex flex-col items-center gap-4">
        {setup.isPending ? (
          <Skeleton className="size-56 rounded-2xl" />
        ) : setup.isError ? (
          <div className="space-y-3 text-center">
            <p role="alert" className="text-destructive">
              {errorText(t, setup.error)}
            </p>
            <Button variant="outline" className="h-11" onClick={() => void setup.refetch()}>
              {t('auth.ui.retry')}
            </Button>
          </div>
        ) : (
          <>
            {/* White tile: QR codes need dark-on-light to scan, also in the dark theme. */}
            <img
              src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(setup.data.qrSvg)}`}
              alt={t('auth.ui.qrAlt')}
              width={224}
              height={224}
              className="size-56 rounded-2xl bg-white p-3"
            />
            {/* On the phone itself a QR cannot be scanned: open the authenticator directly. */}
            <Button asChild variant="outline" className="h-11 sm:hidden">
              <a href={setup.data.otpauthUri}>
                <ArrowSquareOut aria-hidden className="size-5" />
                {t('auth.ui.openInApp')}
              </a>
            </Button>
            <details className="w-full rounded-2xl border p-4">
              <summary className="min-h-6 cursor-pointer font-medium">{t('auth.ui.cantScan')}</summary>
              <p className="mt-3 text-sm text-muted-foreground">{t('auth.ui.manualKey')}</p>
              <p className="mt-2 font-mono text-lg break-all tabular-nums select-all">{setup.data.secret}</p>
              <div className="mt-3">
                <CopyButton text={setup.data.secret.replace(/\s+/g, '')} label={t('auth.ui.copyKey')} />
              </div>
            </details>
          </>
        )}
      </div>

      <OtpField
        ref={otp}
        id="setup-otp"
        label={t('auth.ui.codeLabel')}
        hint={t('auth.ui.setupCodeHint')}
        error={error}
        disabled={!setup.isSuccess}
        onComplete={(c) => void confirm(c)}
      />
      {onCancel ? (
        <Button type="button" variant="ghost" className="h-11 w-full" onClick={onCancel}>
          {t('auth.ui.cancel')}
        </Button>
      ) : null}
    </div>
  );
}
