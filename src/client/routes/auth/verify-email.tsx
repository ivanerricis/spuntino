import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { AuthLayout } from '@/components/auth/auth-layout';
import { SpuntinoLoader } from '@/components/spuntino-loader';
import { MailArt, NotFoundArt } from '@/components/illustrations';
import { Button } from '@/components/ui/button';
import { ApiRequestError } from '@/lib/api';
import { ME_KEY, authApi, errorText, useMe } from '@/lib/auth';
import { useHashToken } from '@/lib/use-hash-token';

type State = { kind: 'loading' | 'ok' | 'invalid' | 'expired' | 'taken' } | { kind: 'error'; message: string };

/** Public page opened from the email: confirms the address on load. */
export function VerifyEmailPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const me = useMe();
  const token = useHashToken();
  const [state, setState] = useState<State>({ kind: token ? 'loading' : 'invalid' });
  // The link works once: never post it twice (StrictMode runs effects twice).
  const sent = useRef(false);

  const verify = useCallback(async () => {
    if (!token) return;
    try {
      const res = await authApi.verifyEmail({ token });
      if (res.me) qc.setQueryData(ME_KEY, res.me);
      // Also cancels a slower /me started before the confirmation, which would bring the old state back.
      void qc.invalidateQueries({ queryKey: ME_KEY });
      setState({ kind: 'ok' });
    } catch (err) {
      const code = err instanceof ApiRequestError ? err.code : '';
      if (code === 'auth.token_expired') setState({ kind: 'expired' });
      else if (code === 'auth.email_taken') setState({ kind: 'taken' });
      else if (code === 'auth.token_invalid' || (err instanceof ApiRequestError && err.fields.token))
        setState({ kind: 'invalid' });
      else setState({ kind: 'error', message: errorText(t, err) });
    }
  }, [token, qc, t]);

  useEffect(() => {
    if (sent.current) return;
    sent.current = true;
    void verify();
  }, [verify]);

  const texts = {
    loading: ['auth.email.verifyTitle', 'auth.email.verifying'],
    ok: ['auth.email.okTitle', 'auth.email.okText'],
    invalid: ['auth.email.invalidTitle', 'auth.email.invalidText'],
    expired: ['auth.email.expiredTitle', 'auth.email.expiredText'],
    taken: ['auth.email.takenTitle', 'auth.email.takenText'],
    error: ['auth.email.verifyTitle', ''],
  } as const;
  const [title, text] = texts[state.kind];
  const bad = state.kind !== 'loading' && state.kind !== 'ok';

  return (
    <AuthLayout art={state.kind === 'invalid' || state.kind === 'expired' ? NotFoundArt : MailArt} title={t(title)}>
      {state.kind === 'loading' ? (
        <div className="flex justify-center">
          <SpuntinoLoader />
        </div>
      ) : null}
      <p role={bad ? 'alert' : 'status'} className="text-center text-pretty">
        {state.kind === 'error' ? state.message : t(text)}
      </p>
      {state.kind === 'error' ? (
        <Button
          className="mt-4 h-11 w-full text-base"
          onClick={() => {
            setState({ kind: 'loading' });
            void verify();
          }}
        >
          {t('auth.ui.retry')}
        </Button>
      ) : null}
      {state.kind === 'loading' ? null : (
        <Button asChild variant={state.kind === 'ok' ? 'default' : 'ghost'} className="mt-4 h-11 w-full text-base">
          <Link to="/">{me.data ? t('auth.email.toApp') : t('auth.ui.backToLogin')}</Link>
        </Button>
      )}
    </AuthLayout>
  );
}
