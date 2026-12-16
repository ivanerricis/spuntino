import { useQueryClient } from '@tanstack/react-query';
import type { Me } from '@shared/auth';
import { useId, useRef, useState, type FormEvent } from 'react';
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
import { Label } from '@/components/ui/label';
import type { ReauthDialogProps } from '@/lib/use-reauth';
import { ME_KEY, authApi, errorText } from '@/lib/auth';
import { OtpField, type OtpFieldHandle } from './otp-field';
import { PasswordInput } from './password-input';

export function ReauthDialog({ open, onConfirmed, onCancel }: ReauthDialogProps) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const me = qc.getQueryData<Me | null>(ME_KEY);
  const needsCode = me?.twoFactorEnabled ?? false;
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const otp = useRef<OtpFieldHandle>(null);
  const code = useRef('');
  const pwId = useId();

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (busy) return;
    if (!password) return setError(t('auth.errors.required'));
    if (needsCode && code.current.length !== 6) return setError(t('auth.errors.totp_format'));
    setBusy(true);
    setError(undefined);
    try {
      const fresh = await authApi.reauth({ password, ...(needsCode ? { code: code.current } : {}) });
      qc.setQueryData(ME_KEY, fresh);
      setPassword('');
      code.current = '';
      onConfirmed();
    } catch (err) {
      setError(errorText(t, err));
      code.current = '';
      otp.current?.reset();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onCancel()}>
      <DialogContent>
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
          {needsCode ? (
            <OtpField
              ref={otp}
              id={`${pwId}-otp`}
              label={t('auth.ui.codeLabel')}
              // One reserved error line for the whole form, under the last field: no second empty row.
              error={error}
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
          <DialogFooter>
            <Button type="button" variant="outline" className="h-11" onClick={onCancel}>
              {t('auth.ui.cancel')}
            </Button>
            <Button type="submit" className="h-11" disabled={busy}>
              {t('auth.ui.confirm')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
