import { useQueryClient } from '@tanstack/react-query';
import type { Me } from '@shared/auth';
import { useId, useRef, useState, type SubmitEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { ReauthDialogProps } from '@/lib/use-reauth';
import { ME_KEY, authApi, errorText, fieldError } from '@/lib/auth';
import { OtpField, type OtpFieldHandle } from './otp-field';
import { PasswordInput } from './password-input';

export function ReauthDialog({ open, onConfirmed, onCancel }: ReauthDialogProps) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onCancel()}>
      <DialogContent>
        {/* Mounted only while open: closing the dialog forgets password, code and error. */}
        <ReauthForm onConfirmed={onConfirmed} onCancel={onCancel} />
      </DialogContent>
    </Dialog>
  );
}

function ReauthForm({ onConfirmed, onCancel }: Omit<ReauthDialogProps, 'open'>) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const me = qc.getQueryData<Me | null>(ME_KEY);
  const needsCode = me?.twoFactorEnabled ?? false;
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  // null until the user switches: the password field keeps the first focus.
  const [mode, setMode] = useState<'code' | 'recovery' | null>(null);
  const recovering = mode === 'recovery';
  const [recoveryCode, setRecoveryCode] = useState('');
  const otp = useRef<OtpFieldHandle>(null);
  const code = useRef('');
  const pwId = useId();

  const submit = async (e?: SubmitEvent) => {
    e?.preventDefault();
    if (busy) return;
    if (!password) return setError(t('auth.errors.required'));
    if (needsCode && recovering && !recoveryCode.trim()) return setError(t('auth.errors.required'));
    if (needsCode && !recovering && code.current.length !== 6) return setError(t('auth.errors.totp_format'));
    setBusy(true);
    setError(undefined);
    try {
      const factor = !needsCode ? {} : recovering ? { recoveryCode } : { code: code.current };
      const fresh = await authApi.reauth({ password, ...factor });
      qc.setQueryData(ME_KEY, fresh);
      onConfirmed();
    } catch (err) {
      setError(fieldError(t, err, 'recoveryCode') ?? errorText(t, err));
      code.current = '';
      otp.current?.reset();
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-4">
      <DialogHeader>
        <DialogTitle>{t('auth.ui.reauthTitle')}</DialogTitle>
        <DialogDescription>{t('auth.ui.reauthIntro')}</DialogDescription>
      </DialogHeader>
      {/* For password managers: which account this password belongs to. */}
      <input type="text" name="username" autoComplete="username" value={me?.username ?? ''} readOnly hidden />
      <div className="space-y-2">
        <Label htmlFor={pwId} className="text-base">
          {t('auth.ui.password')}
        </Label>
        <PasswordInput
          id={pwId}
          name="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
          autoFocus
        />
      </div>
      {needsCode && recovering ? (
        // Same rows and heights as the code field, so switching moves nothing.
        <div className="space-y-2">
          <Label htmlFor={`${pwId}-recovery`} className="text-base">
            {t('auth.ui.recoveryLabel')}
          </Label>
          <Input
            id={`${pwId}-recovery`}
            name="recoveryCode"
            type="text"
            autoComplete="off"
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            required
            autoFocus
            placeholder="XXXXX-XXXXX"
            value={recoveryCode}
            onChange={(e) => setRecoveryCode(e.target.value)}
            aria-invalid={error ? true : undefined}
            aria-describedby={`${pwId}-recovery-error`}
            className="h-14 text-center font-mono text-lg tracking-widest uppercase"
          />
          <p id={`${pwId}-recovery-error`} role="alert" className="min-h-5 text-sm text-destructive">
            {error ?? ''}
          </p>
        </div>
      ) : needsCode ? (
        <OtpField
          ref={otp}
          id={`${pwId}-otp`}
          label={t('auth.ui.codeLabel')}
          // One reserved error line for the whole form, under the last field: no second empty row.
          error={error}
          autoFocus={mode === 'code'}
          onComplete={(c) => {
            code.current = c;
            if (password) void submit();
          }}
        />
      ) : (
        <p role="alert" className="min-h-5 text-sm text-destructive">
          {error ?? ''}
        </p>
      )}
      {needsCode ? (
        <Button
          type="button"
          variant="link"
          className="h-11 w-full whitespace-normal"
          onClick={() => {
            code.current = '';
            setRecoveryCode('');
            setError(undefined);
            setMode(recovering ? 'code' : 'recovery');
          }}
        >
          {recovering ? t('auth.ui.useCode') : t('auth.ui.useRecovery')}
        </Button>
      ) : null}
      <DialogFooter>
        <Button type="button" variant="outline" className="h-11" onClick={onCancel}>
          {t('auth.ui.cancel')}
        </Button>
        <Button type="submit" className="h-11" disabled={busy}>
          {t('auth.ui.confirm')}
        </Button>
      </DialogFooter>
    </form>
  );
}
