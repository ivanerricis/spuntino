import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import { DEFAULT_LOCALE, SUPPORTED_LOCALES, type Locale } from '@shared/constants';
import adminEn from './locales/admin.en.json';
import adminIt from './locales/admin.it.json';
import en from './locales/en.json';
import it from './locales/it.json';
import listsEn from './locales/lists.en.json';
import listsIt from './locales/lists.it.json';
import placesEn from './locales/places.en.json';
import placesIt from './locales/places.it.json';
import shellEn from './locales/shell.en.json';
import shellIt from './locales/shell.it.json';

type Tree = { [key: string]: string | Tree };
/** Deep merge: places.*.json adds keys inside namespaces other files also use (e.g. pages.settings). */
function merge(...trees: Tree[]): Tree {
  const out: Tree = {};
  for (const tree of trees) {
    for (const [k, v] of Object.entries(tree)) {
      const prev = out[k];
      out[k] = typeof v === 'object' && typeof prev === 'object' ? merge(prev, v) : v;
    }
  }
  return out;
}

// shell.*.json: navigation, pages and appearance; places.*.json: places, categories, photos, map, trash, profile;
// lists.*.json: shared lists;
// admin.*.json: administration area and the user's own account (export, deletion).
export const resources = {
  it: { translation: merge(it, shellIt, placesIt, listsIt, adminIt) },
  en: { translation: merge(en, shellEn, placesEn, listsEn, adminEn) },
} as const;

const STORAGE_KEY = 'spuntino:locale';

export function detectLocale(stored: string | null, browser: readonly string[]): Locale {
  const candidates = [stored, ...browser].filter((v): v is string => Boolean(v));
  for (const candidate of candidates) {
    const base = candidate.toLowerCase().split('-')[0];
    if ((SUPPORTED_LOCALES as readonly string[]).includes(base ?? '')) return base as Locale;
  }
  return DEFAULT_LOCALE;
}

export function initI18n(locale: Locale = detectLocale(safeStorageGet(STORAGE_KEY), navigator.languages ?? [])) {
  void i18n.use(initReactI18next).init({
    resources,
    lng: locale,
    fallbackLng: DEFAULT_LOCALE,
    interpolation: { escapeValue: false }, // React already escapes
    returnNull: false,
  });
  document.documentElement.lang = locale;
  i18n.on('languageChanged', (lng) => {
    document.documentElement.lang = lng;
    safeStorageSet(STORAGE_KEY, lng);
  });
  return i18n;
}

function safeStorageGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function safeStorageSet(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* storage unavailable (private mode): ignore */
  }
}

export default i18n;
