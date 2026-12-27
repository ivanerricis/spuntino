import { useSyncExternalStore } from 'react';

/**
 * PWA state shared outside React: a waiting service worker (new version), the browser's install prompt and the
 * connection. The service worker comes from vite-plugin-pwa (`sw.js`, built only for production) and never
 * caches API responses: offline the app shell opens, and the data only for who asked for a copy (lib/offline.ts).
 */

/** Chromium's install prompt event (not in lib.dom). */
interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export interface PwaState {
  /** A new version is installed and waiting: the "Aggiorna" toast. */
  updateReady: boolean;
  /** The version of the server that answered last; null before the first answer. */
  serverVersion: string | null;
  /** The browser offers its install prompt (Chromium on Android and desktop). */
  installable: boolean;
  /** Installed in this visit (the app now opens from the home screen). */
  installed: boolean;
}

let state: PwaState = { updateReady: false, serverVersion: null, installable: false, installed: false };
const listeners = new Set<() => void>();

function set(patch: Partial<PwaState>): void {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function usePwa(): PwaState {
  return useSyncExternalStore(subscribe, () => state);
}

let installEvent: BeforeInstallPromptEvent | null = null;
let skipWaiting: (() => void) | null = null;
let checkForUpdate: (() => void) | null = null;
/** Another tab let the new version in: here only the page is still the old one. */
let tookOver = false;
let checkedVersion: string | null = null;

/** Started before React renders, so the prompt is not missed if the browser fires it early. */
export function watchInstall(win: Window = window): void {
  win.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault(); // shown from Settings, when the user asks
    installEvent = event as BeforeInstallPromptEvent;
    set({ installable: true });
  });
  win.addEventListener('appinstalled', () => {
    installEvent = null;
    set({ installable: false, installed: true });
  });
}

/** Shows the browser's install dialog; true if the user accepted. The prompt can be used only once. */
export async function promptInstall(): Promise<boolean> {
  const event = installEvent;
  if (!event) return false;
  installEvent = null;
  set({ installable: false });
  await event.prompt();
  const { outcome } = await event.userChoice;
  return outcome === 'accepted';
}

/** Opened from the home screen (or as a desktop app window) rather than in a browser tab. */
export function isStandalone(win: Window = window): boolean {
  return (
    win.matchMedia?.('(display-mode: standalone)').matches === true ||
    (win.navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

/** iPhone and iPad (iPadOS reports itself as a Mac with touch): no install prompt, only Share → Add to Home. */
export function isIos(nav: Navigator = navigator): boolean {
  return /iPhone|iPad|iPod/.test(nav.userAgent) || (/Macintosh/.test(nav.userAgent) && nav.maxTouchPoints > 1);
}

/**
 * Registers `/sw.js` (production builds only). A new version waits for `applyUpdate`: UpdatePrompt calls it as soon
 * as nothing typed can be lost. Checked every hour and
 * whenever the API reports a different version.
 */
export async function registerServiceWorker(win: Window = window): Promise<void> {
  if (!('serviceWorker' in win.navigator)) return;
  const { Workbox } = await import('workbox-window');
  const wb = new Workbox('/sw.js', { scope: '/' });
  wb.addEventListener('waiting', () => set({ updateReady: true }));
  let applying = false;
  wb.addEventListener('controlling', () => {
    tookOver = true;
    if (applying) win.location.reload();
  });
  skipWaiting = () => {
    if (tookOver) return win.location.reload();
    applying = true;
    wb.messageSkipWaiting();
  };
  checkForUpdate = () => void wb.update().catch(() => undefined);
  await wb.register();
  win.setInterval(() => checkForUpdate?.(), 60 * 60 * 1000);
}

/** "Aggiorna": the waiting version takes over and the page reloads. */
export function applyUpdate(): void {
  skipWaiting?.();
}

/** Every API response carries the server version: a different one means a new release, so look for it now. */
export function noteServerVersion(version: string | null): void {
  if (!version) return;
  if (version !== state.serverVersion) set({ serverVersion: version });
  if (version === __APP_VERSION__ || version === checkedVersion) return;
  checkedVersion = version;
  checkForUpdate?.();
}

function subscribeOnline(listener: () => void): () => void {
  window.addEventListener('online', listener);
  window.addEventListener('offline', listener);
  return () => {
    window.removeEventListener('online', listener);
    window.removeEventListener('offline', listener);
  };
}

export function useOnline(): boolean {
  return useSyncExternalStore(subscribeOnline, () => navigator.onLine);
}

/** Tests only. */
export function resetPwaForTests(): void {
  state = { updateReady: false, serverVersion: null, installable: false, installed: false };
  installEvent = null;
  skipWaiting = null;
  checkForUpdate = null;
  tookOver = false;
  checkedVersion = null;
}
