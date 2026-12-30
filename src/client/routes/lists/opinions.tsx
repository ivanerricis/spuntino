import { useTranslation } from 'react-i18next';
import { Avatar } from '@/components/avatar';
import { StarRating } from '@/components/places/star-rating';
import { useMe } from '@/lib/auth';
import { useFormat } from '@/lib/format';
import type { visibleOpinions } from './visible-opinions';

/** Face, rating and stars of each, in a row of the caller's. */
export function Opinions({ opinions }: { opinions: ReturnType<typeof visibleOpinions> }) {
  const { t } = useTranslation();
  const format = useFormat();
  const me = useMe().data?.id;
  return opinions.map(({ userId, rating, person }) => (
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
  ));
}
