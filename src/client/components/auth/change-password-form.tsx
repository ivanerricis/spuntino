import { useQueryClient } from '@tanstack/react-query';
import { PASSWORD_MIN, type Me } from '@shared/auth';
import { useId, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { ApiRequestError } from '@/lib/api';
import { ME_KEY, applyAuthState, authApi, errorText, fieldError } from '@/lib/auth';
import { passwordRules } from '@/lib/password-rules';
import { PasswordChecklist } from './password-checklist';
import { PasswordInput } from './password-input';

/**
 * Change password: Settings → Security, and the first access (temporary password).
 * Server errors land next to their field; the button never moves.
 */
export function ChangePasswordForm({ firstAccess = false }: { firstAccess?: boolean }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const me = qc.getQueryData<Me | null>(ME_KEY);
  const [err, setErr] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const [currentPw, setCurrentPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const uid = useId();
  const rules = passwordRules(newPw, me?.username ?? '', currentPw);
  const ready = rules.longEnough && rules.noUsername && rules.differs;

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    // The checklist already shows what is missing: don't send what the server would refuse anyway.
    if (!ready) {
      setErr(new ApiRequestError(400, 'validation', '', undefined, { newPassword: 'auth.errors.password_rules' }));
      document.getElementById(`${uid}-new`)?.focus();
      return;
    }
    const formEl = e.currentTarget;
    const form = new FormData(formEl);
    setBusy(true);
    setErr(undefined);
    try {
      applyAuthState(
        qc,
        await authApi.changePassword({
          currentPassword: String(form.get('current-password') ?? ''),
          newPassword: String(form.get('new-password') ?? ''),
        }),
      );
      if (!firstAccess) {
        formEl.reset();
        setCurrentPw('');
        setNewPw('');
        toast.success(t('auth.ui.passwordChanged'));
      }
    } catch (error) {
      setErr(error);
    } finally {
      setBusy(false);
    }
  };

  const currentErr =
    err instanceof ApiRequestError && err.code === 'auth.invalid_credentials'
      ? t('auth.ui.wrongCurrent')
      : fieldError(t, err, 'currentPassword');
  const newErr = fieldError(t, err, 'newPassword');
  const generalErr = err && !currentErr && !newErr ? errorText(t, err) : undefined;

  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-3">
      <input type="text" name="username" autoComplete="username" value={me?.username ?? ''} readOnly hidden />
      <div className="space-y-2">
        <Label htmlFor={`${uid}-cur`} className="text-base">
          {firstAccess ? t('auth.ui.temporaryPassword') : t('auth.ui.currentPassword')}
        </Label>
        <PasswordInput
          id={`${uid}-cur`}
          name="current-password"
          autoComplete="current-password"
          required
          autoFocus={firstAccess}
          value={currentPw}
          onChange={(e) => setCurrentPw(e.target.value)}
          aria-invalid={currentErr ? true : undefined}
          aria-describedby={`${uid}-cur-err`}
        />
        <p id={`${uid}-cur-err`} className="h-5 truncate text-sm text-destructive">
          {currentErr ?? ''}
        </p>
      </div>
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
          value={newPw}
          onChange={(e) => setNewPw(e.target.value)}
          aria-invalid={newErr ? true : undefined}
          aria-describedby={`${uid}-rules ${uid}-new-err`}
        />
        <p id={`${uid}-new-err`} className="h-5 truncate text-sm text-destructive">
          {newErr ?? ''}
        </p>
        <PasswordChecklist id={`${uid}-rules`} password={newPw} username={me?.username ?? ''} current={currentPw} />
      </div>
      <p role="alert" className="line-clamp-2 h-10 text-sm text-destructive">
        {generalErr ?? ''}
      </p>
      <Button type="submit" className={firstAccess ? 'h-11 w-full text-base' : 'h-11'} disabled={busy}>
        {t('auth.ui.savePassword')}
      </Button>
    </form>
  );
}
