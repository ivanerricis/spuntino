import { Check, Copy, WarningCircle } from '@phosphor-icons/react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';

/**
 * Copies `text`. Visible feedback is the button's own icon (check, or warning on failure). The words
 * "Copiato" / "Copia non riuscita" go only to a screen-reader live region outside the button (button
 * contents are not announced reliably); the button is never disabled, so it can be pressed again.
 */
export function CopyButton({ text, label }: { text: string; label: string }) {
  const { t } = useTranslation();
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const copy = async () => {
    clearTimeout(timer.current);
    try {
      await navigator.clipboard.writeText(text);
      setState('copied');
    } catch {
      setState('failed');
    }
    timer.current = setTimeout(() => setState('idle'), 2500);
  };

  return (
    <span className="inline-flex">
      <Button type="button" variant="outline" className="h-11" onClick={() => void copy()}>
        {state === 'copied' ? (
          <Check aria-hidden weight="bold" className="size-5 text-primary" />
        ) : state === 'failed' ? (
          <WarningCircle aria-hidden weight="bold" className="size-5 text-destructive" />
        ) : (
          <Copy aria-hidden className="size-5" />
        )}
        {label}
      </Button>
      <span aria-live="polite" className="sr-only">
        {state === 'copied' ? t('auth.ui.copied') : state === 'failed' ? t('auth.ui.copyFailed') : ''}
      </span>
    </span>
  );
}
