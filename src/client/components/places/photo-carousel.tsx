import { CaretLeft, CaretRight } from '@phosphor-icons/react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { PhotoDto } from '@shared/places';
import { PhotoViewer } from '@/components/places/photo-viewer';
import { cn } from '@/lib/utils';
import { useSnapScroll } from '@/lib/use-snap-scroll';

const ARROW =
  'absolute top-1/2 grid size-10 -translate-y-1/2 place-items-center rounded-full bg-black/55 text-white outline-none pointer-coarse:hidden hover:bg-black/75 focus-visible:ring-3 focus-visible:ring-white/70 disabled:opacity-40';

/**
 * The photos of a place, one at a time: swipe on a phone, arrows with a mouse, dots everywhere (they are
 * buttons, so nobody has to swipe). Only the photo showing can be focused; tapping it opens the full-screen
 * viewer, and closing the viewer comes back to the photo that was showing there.
 */
export function PhotoCarousel({ photos, placeName }: { photos: PhotoDto[]; placeName: string }) {
  const { t } = useTranslation();
  const { ref, index, go, onScroll } = useSnapScroll(photos.length);
  const [viewer, setViewer] = useState<number | null>(null);
  const openers = useRef<(HTMLButtonElement | null)[]>([]);
  const focusAfterClose = useRef<number | null>(null);
  const many = photos.length > 1;

  // After the viewer closes (and the slide is in place), give focus back to the photo it ended on.
  useEffect(() => {
    if (viewer !== null || focusAfterClose.current === null) return;
    openers.current[focusAfterClose.current]?.focus({ preventScroll: true });
    focusAfterClose.current = null;
  }, [viewer]);

  return (
    <section aria-roledescription={t('photos.carousel')} aria-label={t('photos.title')} className="space-y-2">
      <div className="relative">
        <ul
          ref={ref}
          onScroll={onScroll}
          className="flex snap-x snap-mandatory [scrollbar-width:none] overflow-x-auto overscroll-x-contain rounded-2xl [&::-webkit-scrollbar]:hidden"
        >
          {photos.map((photo, i) => (
            <li key={photo.id} className="w-full shrink-0 snap-center" inert={i !== index}>
              <button
                ref={(el) => {
                  openers.current[i] = el;
                }}
                type="button"
                onClick={() => setViewer(i)}
                aria-label={t('photos.open', { n: i + 1 })}
                className="block w-full rounded-2xl outline-none focus-visible:ring-3 focus-visible:ring-ring/60 focus-visible:ring-inset"
              >
                <img
                  src={photo.url}
                  alt={t('photos.altOf', { n: i + 1, name: placeName })}
                  width={photo.width}
                  height={photo.height}
                  loading={i === 0 ? 'eager' : 'lazy'}
                  decoding="async"
                  className="aspect-[4/3] w-full bg-muted object-cover sm:aspect-video"
                />
              </button>
            </li>
          ))}
        </ul>
        {many ? (
          <>
            <button
              type="button"
              className={cn(ARROW, 'left-2')}
              onClick={() => go(index - 1)}
              disabled={index === 0}
              aria-label={t('photos.previous')}
            >
              <CaretLeft aria-hidden weight="bold" className="size-5" />
            </button>
            <button
              type="button"
              className={cn(ARROW, 'right-2')}
              onClick={() => go(index + 1)}
              disabled={index === photos.length - 1}
              aria-label={t('photos.next')}
            >
              <CaretRight aria-hidden weight="bold" className="size-5" />
            </button>
          </>
        ) : null}
      </div>
      {many ? (
        <>
          <ul className="flex justify-center gap-1">
            {photos.map((photo, i) => (
              <li key={photo.id}>
                <button
                  type="button"
                  onClick={() => go(i)}
                  aria-label={t('photos.goTo', { n: i + 1 })}
                  aria-current={i === index ? 'true' : undefined}
                  className="group grid size-6 place-items-center rounded-full outline-none focus-visible:ring-3 focus-visible:ring-ring/60"
                >
                  <span
                    aria-hidden
                    className={cn(
                      'h-2 rounded-full transition-[width,background-color] motion-reduce:transition-none',
                      i === index ? 'w-4 bg-primary' : 'w-2 bg-muted-foreground/40 group-hover:bg-muted-foreground/70',
                    )}
                  />
                </button>
              </li>
            ))}
          </ul>
          <p aria-live="polite" className="sr-only">
            {t('photos.counter', { n: index + 1, total: photos.length })}
          </p>
        </>
      ) : null}
      {viewer !== null ? (
        <PhotoViewer
          photos={photos}
          placeName={placeName}
          start={viewer}
          onClose={(last) => {
            go(last, true);
            focusAfterClose.current = last;
            setViewer(null);
          }}
        />
      ) : null}
    </section>
  );
}
