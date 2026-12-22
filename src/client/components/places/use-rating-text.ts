import { useTranslation } from 'react-i18next';
import { useFormat } from '@/lib/format';

/** "3,5 stelle" / "3.5 stars": the words a screen reader says for a rating. */
export function useRatingText() {
  const { t } = useTranslation();
  const format = useFormat();
  return (value: number) => t('places.rating.value', { count: value, value: format.rating(value) });
}
