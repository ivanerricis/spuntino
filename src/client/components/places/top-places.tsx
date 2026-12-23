import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import type { CategoryDto } from '@shared/categories';
import type { PlaceSummary } from '@shared/places';
import { useFormat } from '@/lib/format';
import { CategoryIcon } from './category-icon';
import { StarRating } from './star-rating';

/**
 * "I tuoi top 3": the places visited at least twice, most visited first. A row you can swipe on a phone
 * (snap points, the next card peeks in), three columns on larger screens.
 */
export function TopPlaces({
  items,
  categoryOf,
}: {
  items: PlaceSummary[];
  categoryOf: (id: string) => CategoryDto | undefined;
}) {
  const { t } = useTranslation();
  const format = useFormat();
  const uid = useId();
  if (items.length === 0) return null;
  return (
    <section aria-labelledby={`${uid}-title`} className="mb-5 space-y-2">
      <h2 id={`${uid}-title`} className="font-heading text-lg font-semibold">
        {t('visits.top.title')}
      </h2>
      <ul className="-mx-4 flex snap-x snap-mandatory [scrollbar-width:none] gap-3 overflow-x-auto px-4 pb-2 md:mx-0 md:grid md:grid-cols-3 md:overflow-visible md:px-0 [&::-webkit-scrollbar]:hidden">
        {items.map((place, i) => (
          <li
            key={place.id}
            className="relative flex w-[72%] shrink-0 snap-start items-center gap-3 rounded-2xl border bg-card p-3 shadow-xs has-[a:hover]:bg-accent/40 sm:w-[45%] md:w-auto"
          >
            <span className="relative grid size-14 shrink-0 place-items-center overflow-hidden rounded-xl bg-accent text-primary">
              {place.cover ? (
                <img
                  src={place.cover.thumbUrl}
                  alt=""
                  width={56}
                  height={56}
                  loading="lazy"
                  decoding="async"
                  className="size-full object-cover"
                />
              ) : (
                <CategoryIcon name={categoryOf(place.categoryId)?.icon} className="size-7" />
              )}
              <span
                aria-hidden
                className="absolute top-0 left-0 grid size-5 place-items-center rounded-br-lg bg-primary-fill text-xs font-bold text-primary-foreground"
              >
                {i + 1}
              </span>
            </span>
            <div className="min-w-0 flex-1">
              <h3 className="text-base font-semibold">
                <Link
                  to={`/luoghi/${place.id}`}
                  className="block truncate outline-none after:absolute after:inset-0 after:rounded-2xl focus-visible:after:ring-3 focus-visible:after:ring-ring/60"
                >
                  {place.name}
                </Link>
              </h3>
              <p className="truncate text-sm text-muted-foreground">{t('visits.count', { count: place.visitCount })}</p>
              {place.rating ? (
                <span className="flex items-center gap-1.5">
                  <StarRating value={place.rating} size={1} />
                  <span aria-hidden className="text-xs font-semibold tabular-nums">
                    {format.rating(place.rating)}
                  </span>
                </span>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
