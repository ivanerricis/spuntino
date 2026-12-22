import { CheckCircle, Circle, Info } from '@phosphor-icons/react';
import { PASSWORD_MIN } from '@shared/auth';
import { useTranslation } from 'react-i18next';
import { passwordRules } from '@/lib/password-rules';
import { cn } from '@/lib/utils';

/**
 * Live checklist under the new password. Each line says in words whether it is met (icon is not the
 * only signal). Not a live region: announcing every keystroke would be noise; the list is read with the field.
 */
export function PasswordChecklist({
  id,
  password,
  username,
  current,
}: {
  id: string;
  password: string;
  /** Unknown (password reset from a link): the username rule is left to the server. */
  username?: string | undefined;
  current?: string | undefined;
}) {
  const { t } = useTranslation();
  const r = passwordRules(password, username ?? '', current);
  const items: { ok: boolean; text: string }[] = [
    { ok: r.longEnough, text: t('auth.ui.ruleLength', { min: PASSWORD_MIN, count: r.length }) },
    ...(username === undefined ? [] : [{ ok: r.noUsername, text: t('auth.ui.ruleNoUsername') }]),
    ...(current === undefined ? [] : [{ ok: r.differs, text: t('auth.ui.ruleDiffers') }]),
  ];
  return (
    <div id={id} className="space-y-2 rounded-2xl bg-muted/60 p-3 text-sm">
      <p className="font-medium">{t('auth.ui.rulesTitle')}</p>
      <ul className="space-y-1.5">
        {items.map(({ ok, text }) => (
          <li
            key={text.slice(0, 12)}
            className={cn('flex items-start gap-2', ok ? 'text-foreground' : 'text-muted-foreground')}
          >
            {ok ? (
              <CheckCircle aria-hidden weight="fill" className="mt-px size-5 shrink-0 text-primary" />
            ) : (
              <Circle aria-hidden className="mt-px size-5 shrink-0" />
            )}
            <span>
              {text}
              <span className="sr-only"> — {ok ? t('auth.ui.ruleMet') : t('auth.ui.ruleNotMet')}</span>
            </span>
          </li>
        ))}
        <li className="flex items-start gap-2 text-muted-foreground">
          <Info aria-hidden className="mt-px size-5 shrink-0" />
          <span>{t('auth.ui.ruleServer')}</span>
        </li>
      </ul>
      <p className="text-muted-foreground">{t('auth.ui.ruleTip')}</p>
    </div>
  );
}
