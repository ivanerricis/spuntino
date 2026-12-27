import { Check, ShareNetwork } from '@phosphor-icons/react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { PlaceDto } from '@shared/places';
import { NeedsServer } from '@/components/offline';
import { Button } from '@/components/ui/button';
import { shareText } from './share-text';

/**
 * Shares a place without making anything public: the phone's share sheet (WhatsApp, Telegram…) where
 * available, otherwise the text is copied. Feedback is the button's own icon, the words go to screen readers.
 * On phones the button is only its icon.
 */
export function ShareButton({ place, category }: { place: PlaceDto; category: string }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const share = async () => {
    const text = shareText(place, category);
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: place.name, text });
        return;
      } catch (e) {
        if (e instanceof DOMException && e.name === 'AbortError') return; // closed by the user
      }
    }
    try {
      await navigator.clipboard.writeText(text);
      clearTimeout(timer.current);
      setCopied(true);
      timer.current = setTimeout(() => setCopied(false), 2500);
    } catch {
      toast.error(t('places.share.failed'));
    }
  };

  return (
    <>
      <NeedsServer internet>
        <Button variant="outline" className="h-11 max-sm:w-11 max-sm:px-0" onClick={() => void share()}>
          {copied ? (
            <Check aria-hidden weight="bold" className="size-5 text-primary" />
          ) : (
            <ShareNetwork aria-hidden weight="bold" className="size-5" />
          )}
          <span className="max-sm:sr-only">{t('places.share.action')}</span>
        </Button>
      </NeedsServer>
      <span aria-live="polite" className="sr-only">
        {copied ? t('places.share.copied') : ''}
      </span>
    </>
  );
}
