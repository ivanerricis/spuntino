import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import type { CategoryDto } from '@shared/categories';
import type { PlaceSummary } from '@shared/places';
import { CategoryIcon } from './category-icon';

/**
 * "I tuoi top 3": the places visited at least twice, most visited first, small above the list. A row you can swipe on a phone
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
  const uid = useId();
  if (items.length === 0) return null;
  return (
    <section aria-labelledby={`${uid}-title`} className="mb-4">
      <h2 id={`${uid}-title`} className="sr-only">
        {t('visits.top.title')}
      </h2>
      <ul className="-mx-4 flex snap-x snap-mandatory scroll-px-4 [scrollbar-width:none] gap-2 overflow-x-auto px-4 py-1 md:mx-0 md:grid md:grid-cols-3 md:overflow-visible md:px-0 [&::-webkit-scrollbar]:hidden">
        {items.map((place, i) => (
          <li
            key={place.id}
            className="relative flex max-w-[72%] shrink-0 snap-start items-center gap-2.5 rounded-2xl border bg-card py-2 pr-4 pl-2 has-[a:hover]:bg-accent/40 md:max-w-none"
          >
            <span className="relative grid size-10 shrink-0 place-items-center rounded-xl bg-accent text-primary">
              {place.cover ? (
                <img
                  src={place.cover.thumbUrl}
                  alt=""
                  width={40}
                  height={40}
                  loading="lazy"
                  decoding="async"
                  className="size-full rounded-xl object-cover"
                />
              ) : (
                <CategoryIcon name={categoryOf(place.categoryId)?.icon} className="size-6" />
              )}
              <span
                aria-hidden
                className="absolute -top-1 -left-1 grid size-4.5 place-items-center rounded-full bg-primary-fill text-[0.6875rem] font-bold text-primary-foreground"
              >
                {i + 1}
              </span>
            </span>
            <div className="min-w-0 flex-1">
              <h3 className="text-sm font-medium">
                <Link
                  to={`/luoghi/${place.id}`}
                  className="block truncate outline-none after:absolute after:inset-0 after:rounded-2xl focus-visible:after:ring-3 focus-visible:after:ring-ring/60"
                >
                  {place.name}
                </Link>
              </h3>
              <p className="sr-only">{t('visits.count', { count: place.visitCount })}</p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
