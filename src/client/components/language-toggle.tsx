import type { AccountLocale } from '@shared/auth';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { SUPPORTED_LOCALES } from '@shared/constants';
import { useChangeLanguage } from '@/lib/use-change-language';

export function LanguageToggle({ compact = false, labelledBy }: { compact?: boolean; labelledBy?: string }) {
  const { t, i18n } = useTranslation();
  const change = useChangeLanguage();
  const id = useId();
  const lang = (SUPPORTED_LOCALES as readonly string[]).includes(i18n.resolvedLanguage ?? '')
    ? i18n.resolvedLanguage
    : 'it';
  return (
    <>
      {labelledBy ? null : (
        <span id={id} className="sr-only">
          {t('pages.settings.language')}
        </span>
      )}
      <ToggleGroup
        type="single"
        variant="outline"
        aria-labelledby={labelledBy ?? id}
        value={lang}
        onValueChange={(v) => v && void change(v as AccountLocale)}
        className={compact ? undefined : 'w-full'}
      >
        {SUPPORTED_LOCALES.map((l) => (
          <ToggleGroupItem key={l} value={l} lang={l} className={compact ? 'h-11 px-3' : 'h-11'}>
            {compact ? l.toUpperCase() : t(`language.${l}`)}
            {compact ? <span className="sr-only"> {t(`language.${l}`)}</span> : null}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </>
  );
}
