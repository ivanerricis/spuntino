import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { NotFoundArt } from '@/components/illustrations';
import { Button } from '@/components/ui/button';

export function NotFoundPage() {
  const { t } = useTranslation();
  return (
    <div className="mx-auto flex max-w-xl flex-col items-center gap-4 py-6 text-center">
      <NotFoundArt className="aspect-4/3 w-48" />
      <h1 className="font-heading text-2xl font-semibold text-balance">{t('errors.notFound')}</h1>
      <Button asChild variant="secondary">
        <Link to="/">{t('errors.backHome')}</Link>
      </Button>
    </div>
  );
}
