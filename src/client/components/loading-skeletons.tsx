import { useTranslation } from 'react-i18next';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';

/**
 * Placeholders shaped like the content they stand for, so nothing jumps when it arrives.
 * One "Loading…" for screen readers per block; the grey shapes themselves are hidden from them.
 */
export function LoadingBlock({ children, className }: { children: React.ReactNode; className?: string | undefined }) {
  const { t } = useTranslation();
  return (
    <div role="status" aria-busy="true" className={className}>
      <span className="sr-only">{t('common.loading')}</span>
      <div aria-hidden>{children}</div>
    </div>
  );
}

/** A list of rows: icon disc, a title and a shorter line, an action on the right. */
export function RowsSkeleton({ rows = 3, className }: { rows?: number; className?: string | undefined }) {
  return (
    <LoadingBlock className={className}>
      <ul className="divide-y rounded-2xl border bg-card">
        {Array.from({ length: rows }, (_, i) => (
          <li key={i} className="flex items-center gap-3 px-4 py-3">
            <Skeleton className="size-10 shrink-0 rounded-full" />
            <div className="flex-1 space-y-2">
              <Skeleton className={cn('h-4', i % 2 ? 'w-1/2' : 'w-2/3')} />
              <Skeleton className="h-3 w-1/3" />
            </div>
            <Skeleton className="size-9 shrink-0 rounded-lg" />
          </li>
        ))}
      </ul>
    </LoadingBlock>
  );
}
