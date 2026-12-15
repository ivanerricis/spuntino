import { Trophy } from '@phosphor-icons/react';
import { useTranslation } from 'react-i18next';
import { EmptyState } from '@/components/empty-state';
import { PageHeader } from '@/components/page-header';

/** Pages whose content arrives in later phases; for now they show their empty state. */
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
