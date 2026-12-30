import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';

export function ListGone() {
  const { t } = useTranslation();
  return (
    <div className="space-y-3 pt-6 text-center">
      <h1 className="font-heading text-xl font-semibold">{t('lists.detail.goneTitle')}</h1>
      <p className="text-muted-foreground">{t('lists.detail.goneText')}</p>
      <Button asChild variant="secondary" className="h-11">
        <Link to="/liste">{t('lists.detail.goneBack')}</Link>
      </Button>
    </div>
  );
}
