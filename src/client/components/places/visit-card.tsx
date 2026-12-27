import { CalendarCheck, PencilSimple, Receipt, Trash, X } from '@phosphor-icons/react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { VisitDto } from '@shared/visits';
import { NeedsServer } from '@/components/offline';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { useFormat } from '@/lib/format';
import { versioned } from '@/lib/places';
import { PhotoViewer } from './photo-viewer';
import { StarRating } from './star-rating';

/**
 * One visit of a place: day (or "not given"), rating, review, photo thumbnails (they open the full-screen
 * viewer), amount spent and the receipt (full screen on tap). Edit and delete are plain buttons with the day
 * in their name, so a list of visits stays understandable with a screen reader.
 */
export function VisitCard({
  visit,
  placeName,
  onEdit,
  onDelete,
  readOnly,
}: {
  visit: VisitDto;
  placeName: string;
  onEdit: () => void;
  onDelete: () => void;
  readOnly?: boolean;
}) {
  const { t } = useTranslation();
  const format = useFormat();
  const [viewer, setViewer] = useState<number | null>(null);
  const [receiptOpen, setReceiptOpen] = useState(false);
  const day = visit.visitedOn ? format.date(visit.visitedOn) : t('visits.noDate');

  return (
    <li className="space-y-3 rounded-2xl border bg-card p-4 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h3 className="flex items-center gap-2 text-base font-semibold">
          <CalendarCheck aria-hidden weight="duotone" className="size-5 text-primary" />
          {day}
        </h3>
        <span className="flex items-center gap-1.5">
          <StarRating value={visit.rating} size={1.25} />
          <span aria-hidden className="text-sm font-semibold tabular-nums">
            {format.rating(visit.rating)}
          </span>
        </span>
      </div>

      {visit.review ? <p className="text-pretty whitespace-pre-line">{visit.review}</p> : null}

      {visit.photos.length ? (
        <ul className="flex flex-wrap gap-2">
          {visit.photos.map((photo, i) => (
            <li key={photo.id}>
              <button
                type="button"
                onClick={() => setViewer(i)}
                aria-label={t('photos.open', { n: i + 1 })}
                className="block size-16 overflow-hidden rounded-xl bg-muted outline-none focus-visible:ring-3 focus-visible:ring-ring/60"
              >
                <img
                  src={photo.thumbUrl}
                  alt=""
                  width={64}
                  height={64}
                  loading="lazy"
                  decoding="async"
                  className="size-full object-cover"
                />
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      {visit.spent !== null && visit.currency ? (
        <p className="text-sm text-muted-foreground">
          {t('visits.spentValue', { amount: format.money(visit.spent, visit.currency) })}
        </p>
      ) : null}

      {visit.receipt ? (
        <button
          type="button"
          onClick={() => setReceiptOpen(true)}
          aria-label={t('visits.receiptOpen')}
          className="flex min-h-11 items-center gap-2 rounded-xl border p-1 pr-3 text-sm font-medium outline-none hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/60"
        >
          <img
            src={versioned(visit.receipt.thumbUrl, visit.updatedAt)}
            alt=""
            width={40}
            height={40}
            loading="lazy"
            className="size-10 rounded-lg object-cover"
          />
          <Receipt aria-hidden weight="bold" className="size-4" />
          {t('visits.receipt')}
        </button>
      ) : null}

      {readOnly ? null : (
        <div className="flex flex-wrap gap-2 border-t pt-3">
          <NeedsServer>
            <Button type="button" variant="outline" className="h-11" onClick={onEdit}>
              <PencilSimple aria-hidden weight="bold" className="size-5" />
              {t('visits.edit')} <span className="sr-only">{day}</span>
            </Button>
          </NeedsServer>
          <NeedsServer>
            <Button
              type="button"
              variant="ghost"
              className="h-11 text-destructive hover:text-destructive"
              onClick={onDelete}
            >
              <Trash aria-hidden weight="bold" className="size-5" />
              {t('visits.delete')} <span className="sr-only">{day}</span>
            </Button>
          </NeedsServer>
        </div>
      )}

      {viewer !== null ? (
        <PhotoViewer photos={visit.photos} placeName={placeName} start={viewer} onClose={() => setViewer(null)} />
      ) : null}
      {receiptOpen && visit.receipt ? (
        <Dialog open onOpenChange={setReceiptOpen}>
          <DialogContent
            showCloseButton={false}
            className="h-dvh max-h-none w-screen max-w-none gap-0 rounded-none border-0 bg-black p-0 text-white sm:max-w-none"
          >
            <DialogTitle className="sr-only">{t('visits.receiptTitle', { name: placeName })}</DialogTitle>
            <DialogDescription className="sr-only">{day}</DialogDescription>
            <div className="grid h-full w-full place-items-center overflow-auto">
              <img
                src={versioned(visit.receipt.url, visit.updatedAt)}
                alt={t('visits.receiptAlt')}
                width={visit.receipt.width}
                height={visit.receipt.height}
                decoding="async"
                className="max-h-full max-w-full object-contain"
              />
            </div>
            <DialogClose className="absolute top-[max(0.5rem,env(safe-area-inset-top))] right-2 grid size-11 place-items-center rounded-full bg-black/60 text-white outline-none hover:bg-black/80 focus-visible:ring-3 focus-visible:ring-white/70">
              <X aria-hidden weight="bold" className="size-6" />
              <span className="sr-only">{t('common.close')}</span>
            </DialogClose>
          </DialogContent>
        </Dialog>
      ) : null}
    </li>
  );
}
