import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { AuthLayout } from '@/components/auth/auth-layout';
import { LoginArt } from '@/components/illustrations';
import { PasswordInput } from '@/components/auth/password-input';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { AUTH_CONFIG_KEY, applyAuthState, authApi, errorText } from '@/lib/auth';

export function LoginPage({ notice }: { notice?: string | undefined }) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const uid = useId();
  // Until it answers (or if it fails) no email reset is offered.
  const config = useQuery({ queryKey: AUTH_CONFIG_KEY, queryFn: authApi.config, retry: false });

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setError(undefined);
    try {
      const res = await authApi.login({
        identifier: String(form.get('username') ?? ''),
        password: String(form.get('password') ?? ''),
      });
      // The account language wins over the one chosen on this screen.
      if (res.me?.locale && res.me.locale !== i18n.resolvedLanguage) await i18n.changeLanguage(res.me.locale);
      applyAuthState(qc, res);
    } catch (err) {
      setError(errorText(t, err));
      setBusy(false);
    }
  };

  return (
    <AuthLayout art={LoginArt} title={t('auth.ui.loginTitle')} intro={t('auth.ui.loginIntro')}>
      <form onSubmit={(e) => void submit(e)} className="space-y-4" noValidate={false}>
        {notice ? <p className="rounded-xl bg-accent px-4 py-3 text-sm text-accent-foreground">{notice}</p> : null}
        <div className="space-y-2">
          <Label htmlFor={`${uid}-user`} className="text-base">
            {t('auth.ui.identifier')}
          </Label>
          <Input
            id={`${uid}-user`}
            name="username"
            type="text"
            inputMode="email"
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            required
            autoFocus
            className="h-11 text-base"
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${uid}-pw`} className="text-base">
            {t('auth.ui.password')}
          </Label>
          <PasswordInput id={`${uid}-pw`} name="password" autoComplete="current-password" required />
        </div>
        {/* Reserved line for the error: nothing below it moves. */}
        <p role="alert" className="line-clamp-2 h-10 text-sm text-destructive">
          {error ?? ''}
        </p>
        <Button type="submit" className="h-11 w-full text-base" disabled={busy}>
          {busy ? t('auth.ui.signingIn') : t('auth.ui.signIn')}
        </Button>
        {/* Reserved height: the link or the text arrives after the config, without moving anything. */}
        <div className="flex min-h-11 items-center justify-center text-center text-sm">
          {config.data?.passwordResetByEmail ? (
            <Link
              to="/password-dimenticata"
              className="inline-flex min-h-11 items-center rounded-lg px-2 font-medium text-primary underline underline-offset-4 outline-none focus-visible:ring-3 focus-visible:ring-ring/60"
            >
              {t('auth.ui.forgotLink')}
            </Link>
          ) : config.isPending ? null : (
            <p className="text-muted-foreground">{t('auth.ui.forgot')}</p>
          )}
        </div>
      </form>
    </AuthLayout>
  );
}
