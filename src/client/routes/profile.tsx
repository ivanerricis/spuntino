import { GearSix, UserCircle } from '@phosphor-icons/react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { EmptyState } from '@/components/empty-state';
import { PageHeader } from '@/components/page-header';
import { Button } from '@/components/ui/button';

/** Profile: name, home city and avatar arrive with the account API (docs/analisi.md §22.9). */
export function ProfilePage() {
  const { t } = useTranslation();
  return (
    <>
      <div className="flex items-start justify-between gap-4">
        <PageHeader title={t('pages.profile.title')} />
        {/* On phones Settings is not in the bottom bar: it opens from here. */}
        <Button asChild variant="ghost" size="icon" className="size-11 lg:hidden">
          <Link to="/impostazioni" aria-label={t('pages.profile.settings')}>
            <GearSix aria-hidden weight="duotone" className="size-6" />
          </Link>
        </Button>
      </div>
      <EmptyState icon={UserCircle} title={t('pages.profile.emptyTitle')}>
        {t('pages.profile.emptyText')}
      </EmptyState>
    </>
  );
}
