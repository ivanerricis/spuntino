import { useQueryClient } from '@tanstack/react-query';
import { PASSWORD_MIN } from '@shared/auth';
import { useId, useState, type SubmitEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import { AuthLayout } from '@/components/auth/auth-layout';
import { PasswordChecklist } from '@/components/auth/password-checklist';
import { PasswordInput } from '@/components/auth/password-input';
import { NotFoundArt, PasswordArt } from '@/components/illustrations';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { ApiRequestError } from '@/lib/api';
import { authApi, errorText, fieldError, signedOut } from '@/lib/auth';
import { passwordRules } from '@/lib/password-rules';
import { useHashToken } from '@/lib/use-hash-token';

const isTokenError = (err: unknown) =>
  err instanceof ApiRequestError &&
  (err.code === 'auth.token_invalid' || err.code === 'auth.token_expired' || Boolean(err.fields.token));

/** Public page opened from the email. The account name is unknown here: the server checks it. */
export function ResetPasswordPage({ onDone }: { onDone: (notice: string) => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const uid = useId();
  const token = useHashToken();
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [err, setErr] = useState<unknown>();
  const [mismatch, setMismatch] = useState(false);
  const [busy, setBusy] = useState(false);

  const submit = async (e: SubmitEvent) => {
    e.preventDefault();
    if (!token) return;
    setMismatch(false);
    if (!passwordRules(password, '').longEnough) {
      setErr(new ApiRequestError(400, 'validation', '', undefined, { newPassword: 'auth.errors.password_rules' }));
      document.getElementById(`${uid}-new`)?.focus();
      return;
    }
    setErr(undefined);
    if (password !== repeat) {
      setMismatch(true);
      document.getElementById(`${uid}-repeat`)?.focus();
      return;
    }
    setBusy(true);
    try {
      await authApi.resetPassword({ token, newPassword: password });
      // The server closes that account's sessions; this browser may be signed in to another one.
      await authApi.logout().catch(() => undefined);
      signedOut(qc);
      onDone(t('auth.recovery.done'));
      void navigate('/', { replace: true });
    } catch (error) {
      setErr(error);
      setBusy(false);
    }
  };

  if (!token || isTokenError(err)) {
    return (
      <AuthLayout art={NotFoundArt} title={t('auth.recovery.invalidTitle')}>
        <p role="alert" className="text-center text-pretty">
          {t('auth.recovery.invalidText')}
        </p>
        <Button asChild className="mt-4 h-11 w-full text-base">
          <Link to="/password-dimenticata">{t('auth.recovery.askNew')}</Link>
        </Button>
        <Button asChild variant="ghost" className="mt-2 h-11 w-full">
          <Link to="/">{t('auth.ui.backToLogin')}</Link>
        </Button>
      </AuthLayout>
    );
  }

  const newErr = fieldError(t, err, 'newPassword');
  const generalErr = err && !newErr ? errorText(t, err) : undefined;
  return (
    <AuthLayout art={PasswordArt} title={t('auth.recovery.resetTitle')} intro={t('auth.recovery.resetIntro')}>
      <form noValidate onSubmit={(e) => void submit(e)} className="space-y-3">
        <div className="space-y-2">
          <Label htmlFor={`${uid}-new`} className="text-base">
            {t('auth.ui.newPassword')}
          </Label>
          <PasswordInput
            id={`${uid}-new`}
            name="new-password"
            autoComplete="new-password"
            minLength={PASSWORD_MIN}
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-invalid={newErr ? true : undefined}
            aria-describedby={`${uid}-rules ${uid}-new-err`}
          />
          <p id={`${uid}-new-err`} className="min-h-5 text-sm text-destructive">
            {newErr ?? ''}
          </p>
          <PasswordChecklist id={`${uid}-rules`} password={password} />
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${uid}-repeat`} className="text-base">
            {t('auth.recovery.repeat')}
          </Label>
          <PasswordInput
            id={`${uid}-repeat`}
            name="repeat-password"
            autoComplete="new-password"
            required
            value={repeat}
            onChange={(e) => setRepeat(e.target.value)}
            aria-invalid={mismatch ? true : undefined}
            aria-describedby={`${uid}-repeat-err`}
          />
          <p id={`${uid}-repeat-err`} className="min-h-5 text-sm text-destructive">
            {mismatch ? t('auth.recovery.mismatch') : ''}
          </p>
        </div>
        <p role="alert" className="min-h-5 text-sm text-destructive">
          {generalErr ?? ''}
        </p>
        <Button type="submit" className="h-11 w-full text-base" disabled={busy}>
          {t('auth.ui.savePassword')}
        </Button>
      </form>
    </AuthLayout>
  );
}
