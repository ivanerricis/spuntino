import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';

/** A list whose first load failed: says why and offers to try again (never shown as an empty list). */
export function LoadError({ children, onRetry }: { children: ReactNode; onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <div role="alert" className="space-y-3 rounded-2xl border border-dashed p-6 text-center">
      <p>{children}</p>
      <Button variant="secondary" onClick={onRetry}>
        {t('common.retry')}
      </Button>
    </div>
  );
}
