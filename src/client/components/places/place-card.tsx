import { CheckCircle, Circle, Trash } from '@phosphor-icons/react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import type { CategoryDto } from '@shared/categories';
import type { PlaceSummary } from '@shared/places';
import { SwipeRow } from '@/components/swipe-row';
import { errorText } from '@/lib/auth';
import { useFormat } from '@/lib/format';
import { invalidatePlaces, placesApi } from '@/lib/places';
import { undoRemove } from '@/lib/undo-remove';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import { CategoryIcon } from './category-icon';
import { StarRating } from './star-rating';
import { VisitDialog } from './visit-dialog';

/**
 * One place in a list, as a row (thumbnail on the left) or as a card (photo on top, for the grid views).
 * The whole card links to the detail page; the round button is the quick "spunta" for places still to visit
 * (it asks the rating first). Fixed image sizes and ratios: nothing moves when the photos arrive.
 * On touch screens a row can be swiped: right to tick it off, left to move it to the trash (with Undo).
 * Both stay reachable without the gesture: the round button, and "Sposta nel cestino" in the detail page.
 */
export function PlaceCard({
  place,
  category,
  categoryName,
  layout = 'row',
}: {
  place: PlaceSummary;
  category: CategoryDto | undefined;
  categoryName: string;
  layout?: 'row' | 'card';
}) {
  const { t } = useTranslation();
  const format = useFormat();
  const [visitOpen, setVisitOpen] = useState(false);
  const visited = place.status === 'visited';
  const card = layout === 'card';
  const qc = useQueryClient();
  const trash = useMutation({
    mutationFn: () => placesApi.remove(place.id),
    onSuccess: async () => {
      await invalidatePlaces(qc);
      toast.success(t('trash.moved', { name: place.name }), {
        action: {
          label: t('trash.undo'),
          onClick: () => undoRemove(qc, t, place.id),
        },
      });
    },
    onError: (err) => toast.error(errorText(t, err)),
  });
  const picture = place.cover ? (
    <img
      src={place.cover.thumbUrl}
      alt=""
      width={card ? 480 : 64}
      height={card ? 360 : 64}
      loading="lazy"
      decoding="async"
      className="size-full object-cover"
    />
  ) : (
    <CategoryIcon name={category?.icon} className={card ? 'size-10' : 'size-8'} />
  );

  // On cards the status sits on the photo, in a disc that stays readable over any picture.
  const statusClass = card
    ? 'absolute top-2 right-2 z-10 rounded-full bg-card/90 shadow-xs backdrop-blur-sm'
    : 'relative';
  const status = visited ? (
    <span
      className={cn('grid size-11 shrink-0 place-items-center text-primary', statusClass)}
      title={t('places.status.visited')}
    >
      <CheckCircle aria-hidden weight="fill" className="size-7" />
      <span className="sr-only">{t('places.status.visited')}</span>
    </span>
  ) : (
    <>
      <button
        type="button"
        onClick={() => setVisitOpen(true)}
        aria-label={t('places.visit.action', { name: place.name })}
        className={cn(
          'grid size-11 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors outline-none hover:bg-accent hover:text-primary focus-visible:ring-3 focus-visible:ring-ring/60',
          statusClass,
        )}
      >
        <Circle aria-hidden weight="bold" className="size-7" />
      </button>
      {visitOpen ? <VisitDialog place={place} open={visitOpen} onOpenChange={setVisitOpen} /> : null}
    </>
  );

  const text = (
    <div className="min-w-0 flex-1">
      <h3 className="text-base font-semibold">
        {/* Stretched link: the card is one big target, the spunta button stays separate.
            Block and full width, so even a one-letter name is a target of at least 24 px. */}
        <Link
          to={`/luoghi/${place.id}`}
          className="block truncate outline-none after:absolute after:inset-0 after:rounded-2xl focus-visible:after:ring-3 focus-visible:after:ring-ring/60"
        >
          {place.name}
        </Link>
      </h3>
      <p className="truncate text-sm text-muted-foreground">{[categoryName, place.city].filter(Boolean).join(' · ')}</p>
      <div className="mt-1 flex h-5 items-center">
        {visited && place.rating ? (
          <span className="flex items-center gap-1.5">
            <StarRating value={place.rating} size={1} />
            <span aria-hidden className="text-xs font-semibold tabular-nums">
              {format.rating(place.rating)}
            </span>
            {place.visitCount > 1 ? (
              <span className="rounded-full bg-accent px-1.5 text-xs font-semibold text-accent-foreground">
                <span aria-hidden>×{place.visitCount}</span>
                <span className="sr-only">{t('visits.count', { count: place.visitCount })}</span>
              </span>
            ) : null}
          </span>
        ) : (
          <span className="truncate rounded-full bg-secondary px-2 text-xs font-medium text-secondary-foreground">
            {t('places.status.to_visit')}
          </span>
        )}
      </div>
    </div>
  );

  if (card) {
    return (
      <li className="relative flex flex-col overflow-hidden rounded-2xl border bg-card shadow-xs transition-colors has-[a:hover]:bg-accent/40">
        <span className="grid aspect-4/3 w-full place-items-center overflow-hidden bg-accent text-primary">
          {picture}
        </span>
        <div className="p-3">{text}</div>
        {status}
      </li>
    );
  }
  return (
    <SwipeRow
      className="flex items-center gap-3 rounded-2xl border bg-card p-3 shadow-xs has-[a:hover]:bg-accent/40"
      right={
        visited
          ? undefined
          : { label: t('places.swipe.visit'), icon: CheckCircle, tone: 'primary', run: () => setVisitOpen(true) }
      }
      left={{ label: t('places.swipe.trash'), icon: Trash, tone: 'destructive', run: () => trash.mutate() }}
    >
      <span className="grid size-16 shrink-0 place-items-center overflow-hidden rounded-xl bg-accent text-primary">
        {picture}
      </span>
      {text}
      {status}
    </SwipeRow>
  );
}
