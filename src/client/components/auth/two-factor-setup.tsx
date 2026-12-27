import { ArrowSquareOut } from '@phosphor-icons/react';
import { useQuery } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { authApi, errorText } from '@/lib/auth';
import { CopyButton } from './copy-button';
import { OtpField, type OtpFieldHandle } from './otp-field';
import { useHoldReload } from '@/lib/unsaved';
import { RecoveryCodes } from './recovery-codes';

/**
 * Enable 2FA: QR (or key, or a direct link on the same phone) → first code → recovery codes.
 * The codes stay on screen until the user says they saved them: only then `onDone` runs, even though
 * the server already considers the step done.
 */
export function TwoFactorSetup({
  onDone,
  onCancel,
  run,
}: {
  onDone: () => void;
  onCancel?: () => void;
  /** From useReauth: outside the mandatory step, starting asks for the password again. */
  run?: <T>(action: () => Promise<T>) => Promise<T>;
}) {
  const { t } = useTranslation();
  // Loaded again, the page would ask for another QR code.
  useHoldReload();
  // POST through useQuery: one request even when React mounts twice, never refetched behind the user's back.
  const setup = useQuery({
    queryKey: ['auth', '2fa-setup'],
    queryFn: () => (run ? run(authApi.setup2fa) : authApi.setup2fa()),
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

  const qr = setup.isSuccess ? (
    // White tile: QR codes need dark-on-light to scan, also in the dark theme.
    <img
      src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(setup.data.qrSvg)}`}
      alt={t('auth.ui.qrAlt')}
      width={208}
      height={208}
      className="size-52 rounded-2xl bg-white p-3"
    />
  ) : null;
  const manualKey = setup.isSuccess ? (
    <>
      <p className="mt-3 text-sm text-muted-foreground">{t('auth.ui.manualKey')}</p>
      <p className="mt-2 font-mono text-lg break-all tabular-nums select-all">{setup.data.secret}</p>
      <div className="mt-3">
        <CopyButton text={setup.data.secret.replace(/\s+/g, '')} label={t('auth.ui.copyKey')} />
      </div>
    </>
  ) : null;

  /*
   * Fits one screen, no scrolling:
   * - phones: the QR cannot be scanned from the same phone, so "Open in the app" comes first and the QR
   *   (for a second device) sits with the manual key in a collapsed section;
   * - from 768px: two columns, QR on the left, steps and code on the right.
   */
  return (
    <div className="grid grid-cols-1 gap-5 md:grid-cols-[auto_minmax(0,1fr)] md:gap-8">
      <div className="hidden flex-col items-center gap-3 md:flex md:w-52">
        {setup.isPending ? <Skeleton className="size-52 rounded-2xl" /> : qr}
        {setup.isSuccess ? (
          <details className="w-full rounded-2xl border p-3 text-sm">
            <summary className="min-h-6 cursor-pointer font-medium">{t('auth.ui.cantScan')}</summary>
            {manualKey}
          </details>
        ) : null}
      </div>

      <div className="space-y-5">
        <ol className="list-decimal space-y-1.5 ps-5 text-pretty marker:font-semibold marker:text-primary">
          <li>{t('auth.ui.setupStep1')}</li>
          <li>
            <span className="md:hidden">{t('auth.ui.setupStep2Mobile')}</span>
            <span className="hidden md:inline">{t('auth.ui.setupStep2')}</span>
          </li>
          <li>{t('auth.ui.setupStep3')}</li>
        </ol>

        {setup.isError ? (
          <div className="space-y-3 text-center">
            <p role="alert" className="text-destructive">
              {errorText(t, setup.error)}
            </p>
            <Button variant="outline" className="h-11" onClick={() => void setup.refetch()}>
              {t('auth.ui.retry')}
            </Button>
          </div>
        ) : (
          <div className="space-y-3 md:hidden">
            {setup.isPending ? (
              <Skeleton className="h-11 w-full rounded-md" />
            ) : (
              <Button asChild className="h-11 w-full text-base">
                <a href={setup.data.otpauthUri}>
                  <ArrowSquareOut aria-hidden className="size-5" />
                  {t('auth.ui.openInApp')}
                </a>
              </Button>
            )}
            {setup.isSuccess ? (
              <details className="rounded-2xl border p-3 text-sm">
                <summary className="min-h-6 cursor-pointer font-medium">{t('auth.ui.otherDevice')}</summary>
                <div className="mt-3 flex justify-center">{qr}</div>
                {manualKey}
              </details>
            ) : null}
          </div>
        )}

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
    </div>
  );
}
