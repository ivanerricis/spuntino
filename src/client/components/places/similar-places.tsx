import { Warning } from '@phosphor-icons/react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { placesApi } from '@/lib/places';
import { useDebounced } from '@/lib/use-debounced';

/** "Hai già…?": similar names in the user's list. A warning only: duplicates are allowed. */
export function SimilarPlaces({
  name,
  city,
  excludeId,
}: {
  name: string;
  city: string;
  excludeId?: string | undefined;
}) {
  const { t } = useTranslation();
  const q = useDebounced(name.trim(), 400);
  const c = useDebounced(city.trim(), 400);
  const similar = useQuery({
    queryKey: ['places', 'similar', q, c, excludeId],
    queryFn: () => placesApi.similar(q, c || null, excludeId),
    enabled: q.length >= 2,
  });
  const items = q.length >= 2 ? (similar.data?.items ?? []) : [];
  if (items.length === 0) return null;
  const first = items[0]!;
  // One line in the field's reserved row: the first match as a link, the others counted.
  return (
    <p role="status" className="flex items-center gap-1.5 truncate text-muted-foreground">
      <Warning aria-hidden weight="duotone" className="size-4 shrink-0 text-primary" />
      <span className="truncate">
        {t('places.form.similarShort')}{' '}
        <Link
          to={`/luoghi/${first.id}`}
          target="_blank"
          rel="noopener"
          className="text-foreground underline underline-offset-2"
        >
          {[first.name, first.city].filter(Boolean).join(' · ')}
        </Link>
        {items.length > 1 ? ` ${t('places.form.similarMore', { count: items.length - 1 })}` : ''}
      </span>
    </p>
  );
}
