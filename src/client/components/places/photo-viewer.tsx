import { CaretLeft, CaretRight, X } from '@phosphor-icons/react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { PhotoDto } from '@shared/places';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';

const ROUND =
  'grid size-11 place-items-center rounded-full bg-black/60 text-white outline-none hover:bg-black/80 focus-visible:ring-3 focus-visible:ring-white/70 disabled:opacity-30';

/**
 * Full-screen photos of a place. Swiping is the browser's own horizontal scroll with snap points (no gesture
 * code to get wrong); the arrow buttons and the keyboard arrows do the same for everyone else.
 */
export function PhotoViewer({
  photos,
  placeName,
  start,
  onClose,
}: {
  photos: PhotoDto[];
  placeName: string;
  start: number;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const list = useRef<HTMLUListElement>(null);
  const [index, setIndex] = useState(start);

  // Open on the photo that was tapped, without an animated scroll from the first one.
  useEffect(() => {
    const el = list.current;
    if (el) el.scrollLeft = start * el.clientWidth;
  }, [start]);

  const go = (to: number) => {
    const el = list.current;
    if (!el) return;
    const next = Math.max(0, Math.min(photos.length - 1, to));
    const reduce =
      matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.dataset.motion === 'reduce';
    el.scrollTo({ left: next * el.clientWidth, behavior: reduce ? 'auto' : 'smooth' });
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        showCloseButton={false}
        className="h-dvh max-h-none w-screen max-w-none gap-0 rounded-none border-0 bg-black p-0 text-white sm:max-w-none"
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') go(index + 1);
          if (e.key === 'ArrowLeft') go(index - 1);
        }}
      >
        <DialogTitle className="sr-only">{t('photos.viewerTitle', { name: placeName })}</DialogTitle>
        <DialogDescription className="sr-only">{t('photos.viewerHint')}</DialogDescription>
        <ul
          ref={list}
          className="flex h-full snap-x snap-mandatory [scrollbar-width:none] overflow-x-auto overscroll-contain"
          onScroll={(e) => {
            const el = e.currentTarget;
            setIndex(Math.round(el.scrollLeft / Math.max(1, el.clientWidth)));
          }}
        >
          {photos.map((photo, i) => (
            <li key={photo.id} className="grid h-full w-full shrink-0 snap-center place-items-center">
              <img
                src={photo.url}
                alt={t('photos.altOf', { n: i + 1, name: placeName })}
                width={photo.width}
                height={photo.height}
                decoding="async"
                className="max-h-full max-w-full object-contain"
              />
            </li>
          ))}
        </ul>
        <p
          aria-live="polite"
          className="absolute top-[max(1rem,env(safe-area-inset-top))] left-4 rounded-full bg-black/60 px-3 py-1 text-sm font-medium"
        >
          {t('photos.counter', { n: index + 1, total: photos.length })}
        </p>
        <DialogClose className={`absolute top-[max(0.5rem,env(safe-area-inset-top))] right-2 ${ROUND}`}>
          <X aria-hidden weight="bold" className="size-6" />
          <span className="sr-only">{t('common.close')}</span>
        </DialogClose>
        {photos.length > 1 ? (
          <>
            <button
              type="button"
              className={`absolute top-1/2 left-2 -translate-y-1/2 ${ROUND}`}
              onClick={() => go(index - 1)}
              disabled={index === 0}
              aria-label={t('photos.previous')}
            >
              <CaretLeft aria-hidden weight="bold" className="size-6" />
            </button>
            <button
              type="button"
              className={`absolute top-1/2 right-2 -translate-y-1/2 ${ROUND}`}
              onClick={() => go(index + 1)}
              disabled={index === photos.length - 1}
              aria-label={t('photos.next')}
            >
              <CaretRight aria-hidden weight="bold" className="size-6" />
            </button>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
