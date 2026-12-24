import { useQueryClient } from '@tanstack/react-query';
import { addEmailRequest, type AddEmailResponse } from '@shared/auth';
import { useId, useState, type SubmitEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { FormField } from '@/components/form-field';
import { issuesToFields } from '@/components/form-issues';
import { Input } from '@/components/ui/input';
import { ApiRequestError } from '@/lib/api';
import { authApi, errorText, handleAuthError } from '@/lib/auth';
import { ReauthCancelled } from '@/lib/use-reauth';

/** One address field, for the first access step and "change email" in the profile. */
export function EmailForm({
  initial = '',
  run,
  onDone,
  actions,
}: {
  initial?: string;
  /** From useReauth: changing an address already set asks for the password again. */
  run: <T>(action: () => Promise<T>) => Promise<T>;
  onDone: (res: AddEmailResponse, email: string) => void;
  actions: (busy: boolean) => ReactNode;
}) {
  const { t } = useTranslation();
  const uid = useId();
  const qc = useQueryClient();
  const [email, setEmail] = useState(initial);
  const [fieldErr, setFieldErr] = useState<string>();
  const [formErr, setFormErr] = useState<string>();
  const [busy, setBusy] = useState(false);

  const submit = async (e: SubmitEvent) => {
    e.preventDefault();
    setFormErr(undefined);
    const parsed = addEmailRequest.safeParse({ email });
    if (!parsed.success) {
      setFieldErr(t(issuesToFields(parsed.error.issues).email ?? 'auth.errors.email_format'));
      document.getElementById(uid)?.focus();
      return;
    }
    setFieldErr(undefined);
    setBusy(true);
    try {
      const res = await run(() => authApi.addEmail(parsed.data));
      onDone(res, parsed.data.email);
    } catch (err) {
      // The server may have moved on to another step (or the session ended): follow it.
      if (err instanceof ReauthCancelled || handleAuthError(qc, err)) return;
      if (err instanceof ApiRequestError && err.fields.email) setFieldErr(t(err.fields.email));
      else if (err instanceof ApiRequestError && err.code === 'auth.email_taken') setFieldErr(errorText(t, err));
      else setFormErr(errorText(t, err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form noValidate onSubmit={(e) => void submit(e)} className="space-y-2">
      <FormField id={uid} label={t('auth.email.label')} error={fieldErr} required>
        {(ids) => (
          <Input
            id={ids.id}
            name="email"
            type="email"
            inputMode="email"
            autoComplete="email"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            aria-describedby={ids.describedBy}
            aria-invalid={ids.invalid}
            aria-required={ids.required}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="h-11 text-base"
          />
        )}
      </FormField>
      <p role="alert" className="min-h-5 text-sm text-destructive">
        {formErr ?? ''}
      </p>
      {actions(busy)}
    </form>
  );
}
