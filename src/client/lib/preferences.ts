import { useSyncExternalStore } from 'react';
import { accessibleAccent, isHexColor } from './color';

/**
 * Appearance preferences: stored in localStorage (`spuntino:prefs`), applied as attributes on <html>.
 * public/prefs-boot.js applies the same values before first paint: keep the two in sync.
 * Once the account API exists, the server copy (user_preferences) becomes the source of truth.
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
] as const;
export type PaletteAccent = (typeof ACCENTS)[number];
export type ThemePref = 'system' | 'light' | 'dark';
export type TextSize = 'sm' | 'md' | 'lg' | 'xl';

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
}

export const DEFAULT_PREFERENCES: Preferences = {
  theme: 'system',
  accent: 'arancio',
  text: 'md',
  density: 'comfortable',
  contrast: 'normal',
  motion: 'system',
  font: 'default',
};

export const STORAGE_KEY = 'spuntino:prefs';
const DARK_QUERY = '(prefers-color-scheme: dark)';

const oneOf =
  <T extends string>(values: readonly T[]) =>
  (v: unknown): v is T =>
    typeof v === 'string' && (values as readonly string[]).includes(v);
const validators: { [K in keyof Preferences]-?: (v: unknown) => boolean } = {
  theme: oneOf(['system', 'light', 'dark']),
  accent: oneOf([...ACCENTS, 'custom']),
  accentCustom: (v) => typeof v === 'string' && isHexColor(v),
  customLight: (v) => typeof v === 'string' && isHexColor(v),
  customDark: (v) => typeof v === 'string' && isHexColor(v),
  text: oneOf(['sm', 'md', 'lg', 'xl']),
  density: oneOf(['comfortable', 'compact']),
  contrast: oneOf(['normal', 'high']),
  motion: oneOf(['system', 'reduce']),
  font: oneOf(['default', 'hyperlegible']),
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
  return result;
}

function systemPrefersDark(): boolean {
  return typeof matchMedia === 'function' && matchMedia(DARK_QUERY).matches;
}

export function resolveTheme(theme: ThemePref, systemDark = systemPrefersDark()): 'light' | 'dark' {
  return theme === 'system' ? (systemDark ? 'dark' : 'light') : theme;
}

/** Applies preferences to <html> (and the color-scheme meta, so native controls follow the theme). */
export function applyPreferences(prefs: Preferences, root: HTMLElement = document.documentElement) {
  root.classList.toggle('dark', resolveTheme(prefs.theme) === 'dark');
  const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  if (meta) meta.content = prefs.theme === 'system' ? 'light dark' : prefs.theme;
  for (const key of ['accent', 'text', 'density', 'contrast', 'motion', 'font'] as const) {
    root.setAttribute(`data-${key}`, prefs[key]);
  }
  if (prefs.accent === 'custom' && prefs.customLight && prefs.customDark) {
    root.style.setProperty('--accent-custom-light', prefs.customLight);
    root.style.setProperty('--accent-custom-dark', prefs.customDark);
  } else {
    root.style.removeProperty('--accent-custom-light');
    root.style.removeProperty('--accent-custom-dark');
  }
}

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
