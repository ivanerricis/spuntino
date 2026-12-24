import { useTranslation } from 'react-i18next';

/** "3,5" in Italian, "3.5" in English: ratings come in half steps, whole numbers have no decimals. */
export function formatRating(value: number, lang: string): string {
  return new Intl.NumberFormat(lang, { minimumFractionDigits: 0, maximumFractionDigits: 1 }).format(value);
}

/** "23,50 €" / "€23.50": the amount in the currency of the visit. Unknown codes fall back to "23.50 XYZ". */
export function formatMoney(amount: number, currency: string, lang: string): string {
  try {
    return new Intl.NumberFormat(lang, { style: 'currency', currency }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${currency}`;
  }
}

/** An amount as a person would type it, to edit it: "12,5" in Italian, "12.5" in English. No thousands groups. */
export function amountForInput(amount: number, lang: string): string {
  return lang.startsWith('en') ? String(amount) : String(amount).replace('.', ',');
}

/**
 * Parses an amount typed by a person: "12,50", "12.50", "1.234,50", "1,234.50" and "12" are accepted.
 * Returns null for anything else (empty, letters, negative, more than 2 decimals).
 */
export function parseAmount(text: string): number | null {
  const raw = text.trim().replace(/\s/g, '');
  const plain = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(raw);
  if (plain) return Number(plain[2] ? `${plain[1]}.${plain[2]}` : plain[1]);
  // Thousands groups ("1.234", "1.234,50", "1,234.50").
  const grouped = /^(\d{1,3}(?:[.,]\d{3})+)(?:[.,](\d{1,2}))?$/.exec(raw);
  if (!grouped) return null;
  const whole = grouped[1]!.replace(/[.,]/g, '');
  return Number(grouped[2] ? `${whole}.${grouped[2]}` : whole);
}

const FIRST_CURRENCIES = ['EUR', 'USD', 'GBP', 'CHF'];

/** Currencies for the picker: the usual four first, then every ISO code the browser knows, named in `lang`. */
export function currencyOptions(lang: string): { code: string; label: string }[] {
  let all: string[] = FIRST_CURRENCIES;
  try {
    all = (Intl as unknown as { supportedValuesOf: (key: string) => string[] }).supportedValuesOf('currency');
  } catch {
    /* older browser: just the usual ones */
  }
  let names: Intl.DisplayNames | null = null;
  try {
    names = new Intl.DisplayNames(lang, { type: 'currency' });
  } catch {
    /* no display names */
  }
  const rest = all.filter((c) => !FIRST_CURRENCIES.includes(c));
  return [...FIRST_CURRENCIES, ...rest].map((code) => ({ code, label: `${code} · ${names?.of(code) ?? code}` }));
}

/** Formatting helpers bound to the current language. */
export function useFormat() {
  const { i18n } = useTranslation();
  const lang = i18n.language;
  return {
    rating: (value: number) => formatRating(value, lang),
    money: (amount: number, currency: string) => formatMoney(amount, currency, lang),
    date: (iso: string) => new Intl.DateTimeFormat(lang, { dateStyle: 'long' }).format(new Date(`${iso}T12:00:00`)),
    /** The local day of a moment in time. */
    day: (iso: string) => new Intl.DateTimeFormat(lang, { dateStyle: 'long' }).format(new Date(iso)),
  };
}
