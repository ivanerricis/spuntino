import { CaretLeft, CaretRight, X } from '@phosphor-icons/react';
import { useSnapScroll } from '@/lib/use-snap-scroll';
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
  /** Called with the photo that was showing, so the page can scroll to it and give it focus back. */
  onClose: (index: number) => void;
}) {
  const { t } = useTranslation();
  // Opens on the photo that was tapped, without an animated scroll from the first one.
  const { ref, index, go, onScroll } = useSnapScroll(photos.length, start);

  return (
    <Dialog open onOpenChange={(open) => !open && onClose(index)}>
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
          ref={ref}
          className="flex h-full snap-x snap-mandatory [scrollbar-width:none] overflow-x-auto overscroll-contain [&::-webkit-scrollbar]:hidden"
          onScroll={onScroll}
        >
          {photos.map((photo, i) => (
            <li key={photo.id} className="grid h-full w-full shrink-0 snap-center place-items-center">
              <img
                // The one that was tapped at once, the others when they come close. Before src, or it is ignored.
                loading={i === start ? 'eager' : 'lazy'}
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
