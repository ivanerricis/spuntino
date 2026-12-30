import { UsersThree } from '@phosphor-icons/react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { NeedsServer } from '@/components/offline';
import { useListNews } from '@/lib/lists';
import { cn } from '@/lib/utils';

/** The way to the shared lists from the places pages on phones: a dot for invites and new places. */
export function ListsLink({ className }: { className: string }) {
  const { t } = useTranslation();
  const news = useListNews();
  return (
    <NeedsServer>
      <Link
        to="/liste"
        aria-label={t(news ? 'lists.titleNews' : 'lists.title')}
        className={cn(
          'relative grid shrink-0 place-items-center rounded-full border bg-accent text-primary outline-none focus-visible:ring-3 focus-visible:ring-ring/60 lg:hidden',
          className,
        )}
      >
        <UsersThree aria-hidden weight="duotone" className="size-5" />
        {news ? (
          <span
            aria-hidden
            className="absolute -top-0.5 -right-0.5 size-3 rounded-full bg-primary-fill ring-2 ring-background"
          />
        ) : null}
      </Link>
    </NeedsServer>
  );
}
