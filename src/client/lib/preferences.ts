import { useSyncExternalStore } from 'react';
import { PLACE_SORTS, type PlaceSort } from '@shared/places';
import { accessibleAccent, isHexColor } from './color';
import type { StoredPreferences } from '@shared/preferences';

/**
 * Preferences (appearance, list, bottom bar and maps): the app reads the copy in localStorage (`spuntino:prefs`), and
 * the appearance ones are applied as attributes on <html>. public/prefs-boot.js applies the same values before first
 * paint: keep the two in sync. preferences-sync.ts keeps this copy equal on all the devices of the account.
 */
export const ACCENTS = [
  'arancio',
  'pomodoro',
  'lampone',
  'melanzana',
  'mirtillo',
  'menta',
  'basilico',
  'pistacchio',
  'zafferano',
  'cacao',
  'fragola',
  'confetto',
] as const;
export type PaletteAccent = (typeof ACCENTS)[number];
/**
 * "crema" is a warmer light theme; "rosa", "menta" and "lavanda" are pastel ones. "blu" is a night-blue dark theme,
 * "nero" a pure black one (OLED screens).
 */
export const THEMES = ['system', 'light', 'crema', 'rosa', 'menta', 'lavanda', 'dark', 'blu', 'nero'] as const;
export type ThemePref = (typeof THEMES)[number];
export type TextSize = 'sm' | 'md' | 'lg' | 'xl';
/** Shape drawn for ratings; "custom" is the user's uploaded image. */
export const RATING_SHAPES = ['star', 'heart', 'pizza', 'fork', 'fire'] as const;
export type RatingShape = (typeof RATING_SHAPES)[number] | 'custom';
/** Page the app opens on (only when it starts at "/", never when the user taps "Luoghi"). */
export const START_PAGES = ['places', 'to_visit'] as const;
export type StartPage = (typeof START_PAGES)[number];
/** App opened by "Apri nelle mappe". Sharing always uses a Google Maps link, which every phone can open. */
export const MAPS_APPS = ['google', 'apple', 'osm', 'waze'] as const;
export type MapsApp = (typeof MAPS_APPS)[number];
/**
 * How the place lists are laid out. "auto" and "1" are rows; 2-4 are photo cards, and the number is a maximum:
 * at most 2 columns on phones, 3 on tablets, 4 on computers, so a card never gets too small to read.
 */
export const LIST_VIEWS = ['auto', '1', '2', '3', '4'] as const;
export type ListView = (typeof LIST_VIEWS)[number];

/** What a place shows in the lists; its name and the button to tick it off are always there. */
export const CARD_FIELDS = ['photo', 'category', 'city', 'rating', 'visits', 'tags'] as const;
export type CardField = (typeof CARD_FIELDS)[number];
/** What can take the second and the fourth place of the bottom bar. */
export const NAV_CHOICES = ['to_visit', 'map', 'achievements', 'trash', 'lists'] as const;
export type NavChoice = (typeof NAV_CHOICES)[number];

export interface Preferences {
  theme: ThemePref;
  accent: PaletteAccent | 'custom';
  /** #rrggbb chosen by the user, only when accent = 'custom'. */
  accentCustom?: string;
  /** Accessible primaries computed from accentCustom (cached so the boot script needs no maths). */
  customLight?: string;
  customDark?: string;
  text: TextSize;
  density: 'comfortable' | 'compact';
  contrast: 'normal' | 'high';
  motion: 'system' | 'reduce';
  font: 'default' | 'hyperlegible';
  rating: RatingShape;
  /** Key of the uploaded rating image, only when rating = 'custom' (it changes with every upload). */
  ratingImage?: string;
  startPage: StartPage;
  /** Order of the lists when the URL does not choose one. */
  sort: PlaceSort;
  maps: MapsApp;
  listView: ListView;
  /**
   * Words under the icons of the bottom bar (phones and tablets); screen readers always get them.
   * Up to 1.7 it was `navLabels`, on by default and stored with every other choice: the new name lets everyone
   * start from the bar without words.
   */
  navWords: 'show' | 'hide';
  navSecond: NavChoice;
  navFourth: NavChoice;
  /** The fields shown, in no particular order. */
  cardFields: readonly CardField[];
}

/**
 * Ready-made looks: one tap sets background, main colour and rating shape together; every choice can still be
 * changed on its own afterwards. A preset counts as "on" while all three still match.
 */
export const THEME_PRESETS = [
  { id: 'classico', theme: 'system', accent: 'arancio', rating: 'star' },
  { id: 'trattoria', theme: 'crema', accent: 'pomodoro', rating: 'pizza' },
  { id: 'gelateria', theme: 'light', accent: 'lampone', rating: 'heart' },
  { id: 'fragola', theme: 'light', accent: 'fragola', rating: 'heart' },
  { id: 'zucchero', theme: 'rosa', accent: 'confetto', rating: 'heart' },
  { id: 'orto', theme: 'crema', accent: 'basilico', rating: 'fork' },
  { id: 'enoteca', theme: 'dark', accent: 'melanzana', rating: 'star' },
  { id: 'notte', theme: 'nero', accent: 'zafferano', rating: 'fire' },
] as const satisfies readonly {
  id: string;
  theme: ThemePref;
  accent: PaletteAccent;
  rating: (typeof RATING_SHAPES)[number];
}[];
export type ThemePreset = (typeof THEME_PRESETS)[number];

export function activePreset(prefs: Preferences): ThemePreset | undefined {
  return THEME_PRESETS.find((p) => p.theme === prefs.theme && p.accent === prefs.accent && p.rating === prefs.rating);
}

export const DEFAULT_PREFERENCES: Preferences = {
  theme: 'system',
  accent: 'arancio',
  text: 'md',
  density: 'comfortable',
  contrast: 'normal',
  motion: 'system',
  font: 'default',
  rating: 'star',
  startPage: 'places',
  sort: 'recent',
  maps: 'google',
  listView: 'auto',
  navWords: 'hide',
  navSecond: 'to_visit',
  navFourth: 'achievements',
  // The tags make the cards taller: only for who wants them there.
  cardFields: CARD_FIELDS.filter((f) => f !== 'tags'),
};

export const STORAGE_KEY = 'spuntino:prefs';
const DARK_QUERY = '(prefers-color-scheme: dark)';
/** --background of each theme in tokens.css, for the browser's bar. Same values in prefs-boot.js and index.html. */
export const THEME_BACKGROUND: Record<Exclude<ThemePref, 'system'>, string> = {
  light: '#FEF9F5',
  crema: '#FEF2E5',
  rosa: '#FFEDF4',
  menta: '#E6F9F0',
  lavanda: '#F4F0FE',
  dark: '#1C1410',
  blu: '#0D1527',
  nero: '#000000',
};

const oneOf =
  <T extends string>(values: readonly T[]) =>
  (v: unknown): v is T =>
    typeof v === 'string' && (values as readonly string[]).includes(v);
const validators: { [K in keyof Preferences]-?: (v: unknown) => boolean } = {
  theme: oneOf(THEMES),
  accent: oneOf([...ACCENTS, 'custom']),
  accentCustom: (v) => typeof v === 'string' && isHexColor(v),
  customLight: (v) => typeof v === 'string' && isHexColor(v),
  customDark: (v) => typeof v === 'string' && isHexColor(v),
  text: oneOf(['sm', 'md', 'lg', 'xl']),
  density: oneOf(['comfortable', 'compact']),
  contrast: oneOf(['normal', 'high']),
  motion: oneOf(['system', 'reduce']),
  font: oneOf(['default', 'hyperlegible']),
  rating: oneOf([...RATING_SHAPES, 'custom']),
  ratingImage: (v) => typeof v === 'string' && /^[0-9a-f]{32}$/.test(v),
  startPage: oneOf(START_PAGES),
  sort: oneOf(PLACE_SORTS),
  maps: oneOf(MAPS_APPS),
  listView: oneOf(LIST_VIEWS),
  navWords: oneOf(['show', 'hide']),
  navSecond: oneOf(NAV_CHOICES),
  navFourth: oneOf(NAV_CHOICES),
  cardFields: (v) => Array.isArray(v) && v.every(oneOf(CARD_FIELDS)),
};

/** Parses untrusted stored JSON, keeping only valid fields. */
export function parsePreferences(raw: string | null): Preferences {
  let data: Record<string, unknown> = {};
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    if (parsed && typeof parsed === 'object') data = parsed as Record<string, unknown>;
  } catch {
    /* corrupted: fall back to defaults */
  }
  const prefs: Record<string, unknown> = { ...DEFAULT_PREFERENCES };
  for (const key of Object.keys(validators) as (keyof Preferences)[]) {
    if (validators[key](data[key])) prefs[key] = data[key];
  }
  const result = prefs as unknown as Preferences;
  if (result.accent === 'custom' && !(result.accentCustom && result.customLight && result.customDark)) {
    result.accent = DEFAULT_PREFERENCES.accent;
  }
  if (result.navSecond === result.navFourth) {
    result.navSecond = DEFAULT_PREFERENCES.navSecond;
    result.navFourth = DEFAULT_PREFERENCES.navFourth;
  }
  if (result.rating === 'custom' && !result.ratingImage) result.rating = DEFAULT_PREFERENCES.rating;
  return result;
}

function systemPrefersDark(): boolean {
  return typeof matchMedia === 'function' && matchMedia(DARK_QUERY).matches;
}

export function resolveTheme(theme: ThemePref, systemDark = systemPrefersDark()): 'light' | 'dark' {
  if (theme === 'system') return systemDark ? 'dark' : 'light';
  return theme === 'dark' || theme === 'blu' || theme === 'nero' ? 'dark' : 'light';
}

/**
 * Switching theme or colour changes the tokens of every element at once: with colour transitions on,
 * the browser would animate (and repaint) hundreds of elements for 150 ms, which feels like lag.
 * Transitions are switched off for the one frame in which the new values land.
 */
function withoutTransitions(apply: () => void) {
  if (typeof document === 'undefined' || !document.head) {
    apply();
    return;
  }
  const style = document.createElement('style');
  style.textContent = '*,*::before,*::after{transition:none!important}';
  document.head.appendChild(style);
  apply();
  void getComputedStyle(document.body).opacity; // commit the new values with transitions off
  requestAnimationFrame(() => style.remove());
}

/** Applies preferences to <html> (and the color-scheme meta, so native controls follow the theme). */
export function applyPreferences(prefs: Preferences, root: HTMLElement = document.documentElement) {
  withoutTransitions(() => applyNow(prefs, root));
}

function applyNow(prefs: Preferences, root: HTMLElement) {
  const resolved = resolveTheme(prefs.theme);
  root.classList.toggle('dark', resolved === 'dark');
  // The alternative backgrounds sit on top of the light or dark tokens.
  if (prefs.theme === 'system' || prefs.theme === 'light' || prefs.theme === 'dark') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', prefs.theme);
  const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  if (meta) meta.content = prefs.theme === 'system' ? 'light dark' : resolved;
  // Two metas, one per system setting: with "system" each keeps its own colour and the browser picks.
  for (const bar of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    const own = bar.getAttribute('media')?.includes('dark') ? 'dark' : 'light';
    bar.content = THEME_BACKGROUND[prefs.theme === 'system' ? own : prefs.theme];
  }
  for (const key of ['accent', 'text', 'density', 'contrast', 'motion', 'font', 'rating'] as const) {
    root.setAttribute(`data-${key}`, prefs[key]);
  }
  if (prefs.accent === 'custom' && prefs.customLight && prefs.customDark) {
    root.style.setProperty('--accent-custom-light', prefs.customLight);
    root.style.setProperty('--accent-custom-dark', prefs.customDark);
  } else {
    root.style.removeProperty('--accent-custom-light');
    root.style.removeProperty('--accent-custom-dark');
  }
  if (prefs.rating === 'custom' && prefs.ratingImage) {
    root.style.setProperty('--rating-image', `url("${ratingImageUrl(prefs.ratingImage)}")`);
  } else {
    root.style.removeProperty('--rating-image');
  }
}

/** URL of the user's rating image; the key in the query busts the cache after a new upload. */
export const ratingImageUrl = (key: string) => `/api/profile/rating-image?v=${key}`;

// ─── Store ──────────────────────────────────────────────────────────────────
let current: Preferences | null = null;
const listeners = new Set<() => void>();

function read(): Preferences {
  try {
    return parsePreferences(localStorage.getItem(STORAGE_KEY));
  } catch {
    return { ...DEFAULT_PREFERENCES };
  }
}

function emit() {
  for (const l of listeners) l();
}

const chosen = new Set<() => void>();
/** Called when a choice is made on this device (not when the ones of the account arrive). */
export function onPreferencesChosen(fn: () => void) {
  chosen.add(fn);
  return () => {
    chosen.delete(fn);
  };
}

/** The preferences of the account take the place of the device's, except the maps app. Untrusted, like stored ones. */
export function adoptPreferences(saved: Record<string, unknown>) {
  const next = parsePreferences(JSON.stringify({ ...saved, maps: getPreferences().maps }));
  if (JSON.stringify(next) === JSON.stringify(getPreferences())) return;
  current = next;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    /* storage unavailable: still applied for this visit */
  }
  applyPreferences(next);
  emit();
}

export function getPreferences(): Preferences {
  current ??= read();
  return current;
}

/** Updates preferences; choosing a custom colour computes its accessible shades. */
export function setPreferences(patch: Partial<Preferences>) {
  const next: Preferences = { ...getPreferences(), ...patch };
  if (patch.accentCustom) {
    const { light, dark } = accessibleAccent(patch.accentCustom);
    Object.assign(next, { accent: 'custom', customLight: light, customDark: dark });
  }
  current = next;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    /* storage unavailable: still applied for this visit */
  }
  applyPreferences(next);
  emit();
  for (const fn of chosen) fn();
}

export function resetPreferences() {
  current = { ...DEFAULT_PREFERENCES };
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* storage unavailable */
  }
  applyPreferences(current);
  emit();
  for (const fn of chosen) fn();
}

/**
 * The rating image belongs to an account, not to the device: whoever signs in next must not inherit it. The
 * other preferences stay.
 */
export function forgetRatingImage() {
  const { ratingImage, ...rest } = getPreferences();
  if (rest.rating !== 'custom' && !ratingImage) return;
  current = { ...rest, rating: rest.rating === 'custom' ? DEFAULT_PREFERENCES.rating : rest.rating };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(current));
  } catch {
    /* storage unavailable: still applied for this visit */
  }
  applyPreferences(current);
  emit();
}

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  return () => listeners.delete(onChange);
}

let watching = false;
/** Keeps <html> in sync with other tabs and with the OS theme while "system" is selected. Call once at startup. */
export function watchPreferences() {
  if (watching) return;
  watching = true;
  window.addEventListener('storage', (e) => {
    if (e.key !== STORAGE_KEY) return;
    current = parsePreferences(e.newValue);
    applyPreferences(current);
    emit();
  });
  matchMedia(DARK_QUERY).addEventListener('change', () => {
    if (getPreferences().theme === 'system') {
      applyPreferences(getPreferences());
      emit();
    }
  });
  applyPreferences(getPreferences());
}

export function usePreferences(): Preferences {
  return useSyncExternalStore(subscribe, getPreferences, () => DEFAULT_PREFERENCES);
}

// ─── Resolved theme (for components that need it, e.g. the toaster) ─────────
export type ResolvedTheme = 'light' | 'dark';

function subscribeTheme(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  return () => observer.disconnect();
}

function getThemeSnapshot(): ResolvedTheme {
  return document.documentElement.classList.contains('dark') ? 'dark' : 'light';
}

export function useResolvedTheme(): ResolvedTheme {
  return useSyncExternalStore(subscribeTheme, getThemeSnapshot, () => 'light');
}

/** What goes to the account: everything but the maps app, which depends on the device (Apple Maps on the iPhone). */
export function accountPreferences(prefs: Preferences): StoredPreferences {
  const { maps: _device, ...rest } = prefs;
  return Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)) as StoredPreferences;
}
