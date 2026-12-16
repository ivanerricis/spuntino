import { useTranslation } from 'react-i18next';
import { EmptyState } from '@/components/empty-state';
import { AchievementsArt } from '@/components/illustrations';
import { PageHeader } from '@/components/page-header';

/** Pages whose content arrives in later phases; for now they show their empty state. */
export function AchievementsPage() {
  const { t } = useTranslation();
  return (
    <>
      <PageHeader title={t('pages.achievements.title')} />
      <EmptyState art={AchievementsArt} title={t('pages.achievements.emptyTitle')}>
        {t('pages.achievements.emptyText')}
      </EmptyState>
    </>
  );
}
