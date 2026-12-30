import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import type { CategoryDto } from '@shared/categories';
import type { ListMember, ListPlaceDto } from '@shared/lists';
import { Avatar } from '@/components/avatar';
import { CategoryIcon } from '@/components/places/category-icon';
import { StarRating } from '@/components/places/star-rating';
import { useMe } from '@/lib/auth';
import { useFormat } from '@/lib/format';

/** One place of a list: what it is, and the opinions of who shows theirs. */
export function ListPlaceRow({
  listId,
  place,
  category,
  categoryName,
  members,
  isNew,
}: {
  listId: string;
  place: ListPlaceDto;
  category: CategoryDto | undefined;
  categoryName: string;
  members: ListMember[];
  isNew: boolean;
}) {
  const { t } = useTranslation();
  const format = useFormat();
  const me = useMe().data?.id;
  const opinions = place.opinions.flatMap((o) => {
    const person = members.find((m) => m.userId === o.userId);
    return person ? [{ ...o, person }] : [];
  });
  return (
    <li className="relative flex items-center gap-3 rounded-2xl border bg-card p-3 shadow-xs has-[a:hover]:bg-accent/40">
      <span className="grid size-16 shrink-0 place-items-center rounded-xl bg-accent text-primary">
        <CategoryIcon name={category?.icon} className="size-8" />
      </span>
      <div className="min-w-0 flex-1">
        <h2 className="flex items-center gap-2 text-base font-semibold">
          <Link
            to={`/liste/${listId}/luoghi/${place.id}`}
            className="min-w-0 truncate outline-none after:absolute after:inset-0 after:rounded-2xl focus-visible:after:ring-3 focus-visible:after:ring-ring/60"
          >
            {place.name}
          </Link>
          {isNew ? (
            <span className="shrink-0 rounded-full bg-primary-fill px-2 text-xs font-semibold text-primary-foreground">
              {t('lists.new')}
            </span>
          ) : null}
        </h2>
        <p className="truncate text-sm text-muted-foreground">
          {[categoryName, place.city].filter(Boolean).join(' · ')}
        </p>
        <div className="mt-1 flex min-h-6 flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          {opinions.map(({ userId, rating, person }) => (
            <span key={userId} className="flex items-center gap-1.5 font-semibold">
              <span className="sr-only">
                {userId === me
                  ? t('lists.detail.yourRating', { rating: format.rating(rating) })
                  : t('lists.detail.ratingBy', { name: person.name, rating: format.rating(rating) })}
              </span>
              <span aria-hidden className="flex items-center gap-1.5">
                <Avatar avatar={person.avatar} name={person.name} className="size-6" />
                <span className="tabular-nums">{format.rating(rating)}</span>
                <StarRating value={rating} size={0.8} className="max-[359px]:hidden" />
              </span>
            </span>
          ))}
          {opinions.length === 0 ? (
            <span className="truncate text-muted-foreground">
              {isNew && place.addedBy && place.addedBy.userId !== me
                ? t('lists.detail.addedBy', { name: place.addedBy.name })
                : t('lists.detail.noOpinion')}
            </span>
          ) : null}
        </div>
      </div>
    </li>
  );
}
