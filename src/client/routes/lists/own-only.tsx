import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/utils';

export function OwnOnlyNote({ className }: { className?: string }) {
  const { t } = useTranslation();
  return <p className={cn('text-sm text-pretty text-muted-foreground', className)}>{t('lists.offlineNote')}</p>;
}
