import { Bookmarks, ForkKnife, PlusCircle, Trophy } from '@phosphor-icons/react';
import { useTranslation } from 'react-i18next';
import { EmptyState } from '@/components/empty-state';
import { PageHeader } from '@/components/page-header';

/** Pages whose content arrives in the next phases; for now they show their empty state. */
export function PlacesPage() {
  const { t } = useTranslation();
  return (
    <>
      <PageHeader title={t('pages.places.title')} />
      <EmptyState icon={ForkKnife} title={t('pages.places.emptyTitle')}>
        {t('pages.places.emptyText')}
      </EmptyState>
    </>
  );
}

export function ToVisitPage() {
  const { t } = useTranslation();
  return (
    <>
      <PageHeader title={t('pages.toVisit.title')} />
      <EmptyState icon={Bookmarks} title={t('pages.toVisit.emptyTitle')}>
        {t('pages.toVisit.emptyText')}
      </EmptyState>
    </>
  );
}

export function AddPlacePage() {
  const { t } = useTranslation();
  return (
    <>
      <PageHeader title={t('pages.add.title')} />
      <EmptyState icon={PlusCircle} title={t('pages.add.emptyTitle')}>
        {t('pages.add.emptyText')}
      </EmptyState>
    </>
  );
}

export function AchievementsPage() {
  const { t } = useTranslation();
  return (
    <>
      <PageHeader title={t('pages.achievements.title')} />
      <EmptyState icon={Trophy} title={t('pages.achievements.emptyTitle')}>
        {t('pages.achievements.emptyText')}
      </EmptyState>
    </>
  );
}
