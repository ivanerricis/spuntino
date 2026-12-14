import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';

export function NotFoundPage() {
  const { t } = useTranslation();
  return (
    <div className="mx-auto max-w-xl space-y-4 text-center">
      <h1 className="text-2xl font-semibold">{t('errors.notFound')}</h1>
      <Button asChild variant="secondary">
        <Link to="/">{t('errors.backHome')}</Link>
      </Button>
    </div>
  );
}
