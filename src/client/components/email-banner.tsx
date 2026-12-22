import { EnvelopeSimple, X } from '@phosphor-icons/react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { useMe } from '@/lib/auth';

/** Reminder while a new address waits for its link; closing it lasts until reload or another address. */
export function EmailBanner() {
  const { t } = useTranslation();
  const pending = useMe().data?.pendingEmail;
  const [closed, setClosed] = useState<string>();
  if (!pending || closed === pending) return null;
  return (
    <section
      aria-label={t('auth.email.section')}
      className="mb-4 flex items-start gap-3 rounded-2xl border border-primary/30 bg-accent py-2 pr-2 pl-4 text-sm text-accent-foreground"
    >
      <EnvelopeSimple aria-hidden weight="duotone" className="mt-3 size-5 shrink-0" />
      <p className="min-w-0 flex-1 py-3 break-words">{t('auth.email.banner', { email: pending })}</p>
      <Button
        type="button"
        variant="ghost"
        className="size-11 shrink-0"
        aria-label={t('auth.email.dismiss')}
        onClick={() => setClosed(pending)}
      >
        <X aria-hidden className="size-5" />
      </Button>
    </section>
  );
}
