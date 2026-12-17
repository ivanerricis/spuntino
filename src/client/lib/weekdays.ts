import { useTranslation } from 'react-i18next';

/** ISO weekday names in the interface language (1 = Monday). 1 January 2024 was a Monday. */
export function useWeekdays(): { value: number; label: string }[] {
  const { i18n } = useTranslation();
  const fmt = new Intl.DateTimeFormat(i18n.resolvedLanguage ?? i18n.language, { weekday: 'long' });
  return [1, 2, 3, 4, 5, 6, 7].map((d) => ({ value: d, label: fmt.format(new Date(2024, 0, d)) }));
}
