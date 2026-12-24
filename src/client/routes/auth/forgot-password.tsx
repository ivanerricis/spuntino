import { forgotPasswordRequest } from '@shared/auth';
import { useId, useState, type SubmitEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { AuthLayout } from '@/components/auth/auth-layout';
import { FormField } from '@/components/form-field';
import { issuesToFields } from '@/components/form-issues';
import { MailArt } from '@/components/illustrations';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { authApi, errorText } from '@/lib/auth';

/** Public page. The answer is the same whether or not the account exists. */
export function ForgotPasswordPage() {
  const { t } = useTranslation();
  const uid = useId();
  const [identifier, setIdentifier] = useState('');
  const [fieldErr, setFieldErr] = useState<string>();
  const [formErr, setFormErr] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  const submit = async (e: SubmitEvent) => {
    e.preventDefault();
    setFormErr(undefined);
    const parsed = forgotPasswordRequest.safeParse({ identifier });
    if (!parsed.success) {
      setFieldErr(t(issuesToFields(parsed.error.issues).identifier ?? 'auth.errors.required'));
      return;
    }
    setFieldErr(undefined);
    setBusy(true);
    try {
      await authApi.forgotPassword(parsed.data);
      setSent(true);
    } catch (err) {
      setFormErr(errorText(t, err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout
      art={MailArt}
      title={t('auth.recovery.forgotTitle')}
      intro={sent ? undefined : t('auth.recovery.forgotIntro')}
    >
      {sent ? (
        <p role="status" className="text-center text-pretty">
          {t('auth.recovery.sent')}
        </p>
      ) : (
        <form noValidate onSubmit={(e) => void submit(e)} className="space-y-2">
          <FormField id={uid} label={t('auth.ui.identifier')} error={fieldErr} required>
            {(ids) => (
              <Input
                id={ids.id}
                name="username"
                type="text"
                inputMode="email"
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                aria-describedby={ids.describedBy}
                aria-invalid={ids.invalid}
                aria-required={ids.required}
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                className="h-11 text-base"
              />
            )}
          </FormField>
          <p role="alert" className="min-h-5 text-sm text-destructive">
            {formErr ?? ''}
          </p>
          <Button type="submit" className="h-11 w-full text-base" disabled={busy}>
            {t('auth.recovery.send')}
          </Button>
        </form>
      )}
      <Button asChild variant="ghost" className="mt-3 h-11 w-full">
        <Link to="/">{t('auth.ui.backToLogin')}</Link>
      </Button>
    </AuthLayout>
  );
}
