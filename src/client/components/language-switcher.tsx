import { Translate } from '@phosphor-icons/react';
import { useTranslation } from 'react-i18next';
import { SUPPORTED_LOCALES } from '@shared/constants';
import { Button } from '@/components/ui/button';

/** Toggles between the supported languages. Full preferences screen arrives in a later phase. */
export function LanguageSwitcher() {
  const { t, i18n } = useTranslation();
  const current = i18n.resolvedLanguage ?? 'it';
  const next = SUPPORTED_LOCALES.find((l) => l !== current) ?? 'it';
  return (
    <Button
      variant="ghost"
      size="sm"
      onClick={() => void i18n.changeLanguage(next)}
      aria-label={`${t('language.label')}: ${t(`language.${next}`)}`}
    >
      <Translate aria-hidden className="size-5" />
      <span>{t(`language.${next}`)}</span>
    </Button>
  );
}
