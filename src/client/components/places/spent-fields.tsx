import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { FormField } from '@/components/form-field';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { currencyOptions } from '@/lib/format';

/**
 * "Quanto hai speso": the amount (typed with a comma or a dot) and its currency, side by side.
 * The currency list is every ISO code the browser knows, named in the user's language; EUR, USD, GBP and CHF first.
 */
export function SpentFields({
  idPrefix,
  spent,
  onSpent,
  currency,
  onCurrency,
  spentError,
  currencyError,
}: {
  idPrefix: string;
  spent: string;
  onSpent: (value: string) => void;
  currency: string;
  onCurrency: (value: string) => void;
  spentError?: string | null;
  currencyError?: string | null;
}) {
  const { t, i18n } = useTranslation();
  const currencies = useMemo(() => currencyOptions(i18n.language), [i18n.language]);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)] gap-x-3">
      <FormField id={`${idPrefix}-spent`} label={t('visits.spent')} error={spentError}>
        {({ id, describedBy, invalid }) => (
          <Input
            id={id}
            type="text"
            inputMode="decimal"
            autoComplete="off"
            className="h-11 text-base"
            placeholder="0,00"
            value={spent}
            onChange={(e) => onSpent(e.target.value)}
            aria-invalid={invalid}
            aria-describedby={describedBy}
          />
        )}
      </FormField>
      <FormField id={`${idPrefix}-currency`} label={t('visits.currency')} error={currencyError}>
        {({ id, describedBy, invalid }) => (
          <Select value={currency} onValueChange={onCurrency}>
            <SelectTrigger
              id={id}
              className="h-11 w-full text-base"
              aria-invalid={invalid}
              aria-describedby={describedBy}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="max-h-72">
              {currencies.map((c) => (
                <SelectItem key={c.code} value={c.code}>
                  {c.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </FormField>
    </div>
  );
}
