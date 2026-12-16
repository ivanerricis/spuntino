import { CheckCircle, Circle } from '@phosphor-icons/react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import type { CategoryDto } from '@shared/categories';
import type { PlaceSummary } from '@shared/places';
import { CategoryIcon } from './category-icon';
import { StarRating } from './star-rating';
import { VisitDialog } from './visit-dialog';

/**
 * One place in a list. The whole card links to the detail page; the round button on the right is the
 * quick "spunta" for places still to visit (it asks the rating first). Fixed thumbnail size: no layout shift.
 */
export function PlaceCard({
  place,
  category,
  categoryName,
}: {
  place: PlaceSummary;
  category: CategoryDto | undefined;
  categoryName: string;
}) {
  const { t } = useTranslation();
  const [visitOpen, setVisitOpen] = useState(false);
  const visited = place.status === 'visited';
  return (
    <li className="relative flex items-center gap-3 rounded-2xl border bg-card p-3 shadow-xs transition-colors has-[a:hover]:bg-accent/40">
      <span className="grid size-16 shrink-0 place-items-center overflow-hidden rounded-xl bg-accent text-primary">
        {place.cover ? (
          <img
            src={place.cover.thumbUrl}
            alt=""
            width={64}
            height={64}
            loading="lazy"
            decoding="async"
            className="size-full object-cover"
          />
        ) : (
          <CategoryIcon name={category?.icon} className="size-8" />
        )}
      </span>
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
        <p className="truncate text-sm text-muted-foreground">
          {[categoryName, place.city].filter(Boolean).join(' · ')}
        </p>
        <div className="mt-1 flex h-5 items-center">
          {visited && place.rating ? (
            <StarRating value={place.rating} size={1} />
          ) : (
            <span className="rounded-full bg-secondary px-2 text-xs font-medium text-secondary-foreground">
              {t('places.status.to_visit')}
            </span>
          )}
        </div>
      </div>
      {visited ? (
        <span
          className="relative grid size-11 shrink-0 place-items-center text-primary"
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
            className="relative grid size-11 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors outline-none hover:bg-accent hover:text-primary focus-visible:ring-3 focus-visible:ring-ring/60"
          >
            <Circle aria-hidden weight="bold" className="size-7" />
          </button>
          {visitOpen ? <VisitDialog place={place} open={visitOpen} onOpenChange={setVisitOpen} /> : null}
        </>
      )}
    </li>
  );
}
