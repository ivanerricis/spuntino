import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import type { Me } from '@shared/auth';
import type { CategoriesResponse } from '@shared/categories';
import { VERSION_HEADER } from '@shared/constants';
import {
  OFFLINE_DETAILS_MAX,
  OFFLINE_LISTS_MAX,
  type OfflineDetailsResponse,
  type OfflineIndexResponse,
  type OfflineListsDetailsResponse,
  type OfflineListsIndexResponse,
} from '@shared/offline';
import type { PlaceDto } from '@shared/places';
import { ApiRequestError, apiFetch } from './api';
import { getPreferences, ratingImageUrl } from './preferences';
import { useOnline } from './pwa';
import { serverIsUpdating } from './server-update';

/**
 * "Leggi senza rete": a copy of the user's places (texts and small photos, never the receipts) and of their shared
 * lists (never the opinions of others) on this device, only where the user switched it on. Everything is in one Cache
 * Storage cache, so forgetting it is a single delete; the service worker takes the photos from there
 * (scripts/sw-photos.ts). Read only: changes always need the server.
 *
 * The copy goes away with the session (signedOut), when the option is switched off, and after 30 days without the
 * server. Nothing runs while the app is closed: an old copy is refused, and deleted, the next time the app opens.
 */
const KEY = 'spuntino:offline';
/** Also in scripts/sw-photos.ts, which cannot import it. */
export const OFFLINE_CACHE = 'spuntino-offline';
const COPY_URL = '/offline-copy.json';
const DAY_MS = 86_400_000;
export const COPY_MAX_AGE_MS = 30 * DAY_MS;
/** With a copy at hand, how long the server may take before the copy answers. */
const PATIENCE_MS = 8000;
const PROBE_MS = 15_000;
const PHOTOS_AT_ONCE = 4;

export const OFFLINE_KEY = ['offline-copy'] as const;
/**
 * For the queries that the copy can answer. By default a query waits for the browser to say it is online: it would
 * never get to the copy.
 */
export const FROM_COPY = { networkMode: 'always', refetchOnReconnect: true } as const;

interface Stored {
  /** Who switched it on; null when it is off. It stays after signing out, for when the same user is back. */
  user: string | null;
  /** When the server last gave this copy; null when there is none. */
  syncedAt: number | null;
  /** When the copy was last deleted: a synchronisation begun before then must not bring it back. */
  wipedAt: number;
}

export interface OfflineCopy {
  me: Me;
  categories: CategoriesResponse;
  places: OfflineDetailsResponse['items'];
  /** Missing in a copy written by 1.12, and until the lists could be saved. */
  lists?: {
    /** Of its own: the places may go on being saved while the lists cannot, and these must not outlive 30 days. */
    syncedAt: number;
    items: OfflineListsDetailsResponse['items'];
  };
}

interface State extends Stored {
  /** The server does not answer: the pages show the copy. */
  reading: boolean;
}

const listeners = new Set<() => void>();
let state: State | null = null;

function readStored(): Stored {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Stored> | null;
    return {
      user: typeof s?.user === 'string' ? s.user : null,
      syncedAt: typeof s?.syncedAt === 'number' ? s.syncedAt : null,
      wipedAt: typeof s?.wipedAt === 'number' ? s.wipedAt : 0,
    };
  } catch {
    return { user: null, syncedAt: null, wipedAt: 0 };
  }
}

const getState = (): State => (state ??= { ...readStored(), reading: false });

function setState(patch: Partial<State>) {
  state = { ...getState(), ...patch };
  const { reading: _, ...stored } = state;
  try {
    localStorage.setItem(KEY, JSON.stringify(stored));
  } catch {
    /* storage unavailable: nothing is kept after this visit */
  }
  for (const l of listeners) l();
}

function subscribe(onChange: () => void) {
  const onStorage = (e: StorageEvent) => {
    if (e.key !== KEY) return;
    const stored = readStored();
    state = { ...stored, reading: getState().reading && stored.syncedAt !== null };
    onChange();
  };
  listeners.add(onChange);
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener('storage', onStorage);
  };
}

/** Cache Storage and the service worker exist only on https (or on this same computer). */
export const offlineSupported = () => 'caches' in window && 'serviceWorker' in navigator;

/** The clock set back must not keep a copy alive: a day of tolerance, then the date is not believed. */
const tooOld = (syncedAt: number) => Date.now() - syncedAt > COPY_MAX_AGE_MS || syncedAt - Date.now() > DAY_MS;

const hasCopy = ({ user, syncedAt } = getState()) => user !== null && syncedAt !== null && !tooOld(syncedAt);

/** Deletes the copy. The note comes first: from then on nothing reads it, even if the page closes right now. */
export async function forgetCopy(): Promise<void> {
  if (getState().user !== null || getState().syncedAt !== null) {
    setState({ syncedAt: null, reading: false, wipedAt: Date.now() });
  }
  if (offlineSupported()) await caches.delete(OFFLINE_CACHE).catch(() => false);
}

/** When the app opens: whatever must no longer be here goes away (too old, or a deletion that was cut short). */
export function cleanUpCopy(): void {
  if (!hasCopy()) void forgetCopy();
}

/** The user the server answered with: the copy of somebody else goes away. */
export function noteUser(userId: string): void {
  if (getState().syncedAt !== null && getState().user !== userId) void forgetCopy();
}

async function readCopy(): Promise<OfflineCopy | null> {
  if (!hasCopy()) return null;
  try {
    const cache = await caches.open(OFFLINE_CACHE);
    const copy = (await (await cache.match(COPY_URL))?.json()) as OfflineCopy | undefined;
    if (copy && copy.me.id === getState().user) {
      if (copy.lists && tooOld(copy.lists.syncedAt)) delete copy.lists;
      return copy;
    }
  } catch {
    /* unreadable, as if it were not there */
  }
  // The browser may have made room for something else.
  await forgetCopy();
  return null;
}

/** No answer from Spuntino: no network, too slow, or the proxy in front saying the server is down. */
const unreachable = (err: unknown) =>
  err instanceof ApiRequestError
    ? err.code === 'http_error' && err.status >= 502 && err.status <= 504
    : err instanceof TypeError || (err instanceof DOMException && err.name === 'TimeoutError');

/** Something the copy does not have. */
export class NotInCopyError extends Error {}

/**
 * Asks the server, and without an answer the copy (if there is one). Once the copy has answered it goes on answering,
 * without waiting for the server each time, until useOfflineProbe hears from the server again.
 */
export async function withCopy<T>(
  load: (init: RequestInit) => Promise<T>,
  fromCopy: (copy: OfflineCopy) => T | undefined,
): Promise<T> {
  if (!hasCopy()) return load({});
  let failure: unknown;
  if (!getState().reading) {
    try {
      return await load({ signal: AbortSignal.timeout(PATIENCE_MS) });
    } catch (err) {
      // During an update there is a screen that says so.
      if (!unreachable(err) || serverIsUpdating()) throw err;
      failure = err;
    }
  }
  const copy = await readCopy();
  if (!copy) throw failure ?? new NotInCopyError();
  if (!getState().reading) setState({ reading: true });
  const answer = fromCopy(copy);
  if (answer === undefined) throw new NotInCopyError();
  return answer;
}

export const placesIn = (copy: OfflineCopy): PlaceDto[] => copy.places.map((p) => p.place);

/**
 * The lists for the new copy: only the ones that changed are asked for. A failure keeps what was there, except the
 * lists the server no longer counts the user in; it never stops their own places from being saved. Null when the
 * answer is for another user.
 */
async function syncLists(userId: string, before: OfflineCopy['lists'], signal: AbortSignal) {
  // These end the whole synchronisation: nothing may be written.
  const rethrow = (err: unknown) => {
    if (signal.aborted || (err instanceof ApiRequestError && err.status === 401)) throw err;
  };
  let index: OfflineListsIndexResponse;
  try {
    index = await apiFetch<OfflineListsIndexResponse>('/api/lists/offline', { signal });
  } catch (err) {
    rethrow(err);
    return before;
  }
  if (index.userId !== userId) return null;
  const known = new Map(before?.items.map((i) => [i.list.id, i]));
  const changed = index.items.filter((i) => known.get(i.id)?.version !== i.version).map((i) => i.id);
  for (let i = 0; i < changed.length; i += OFFLINE_LISTS_MAX) {
    const ids = changed.slice(i, i + OFFLINE_LISTS_MAX);
    try {
      const { items } = await apiFetch<OfflineListsDetailsResponse>(`/api/lists/offline/details?ids=${ids.join(',')}`, {
        signal,
      });
      // One left out meanwhile is not the user's any more.
      for (const id of ids) known.delete(id);
      for (const item of items) known.set(item.list.id, item);
    } catch (err) {
      // The old ones stay, with their old version: asked for again next time.
      rethrow(err);
    }
  }
  return { syncedAt: Date.now(), items: index.items.flatMap((i) => known.get(i.id) ?? []) };
}

/** Brings the copy up to date: only the places and lists that changed, then only the photos that are missing. */
export async function syncCopy(me: Me, signal: AbortSignal): Promise<number | null> {
  const { user, wipedAt } = getState();
  if (user !== me.id) return null;
  // Read from the storage: "Esci" may have been in another tab.
  const stopped = () => signal.aborted || readStored().wipedAt !== wipedAt || readStored().user !== user;

  const [index, categories] = await Promise.all([
    apiFetch<OfflineIndexResponse>('/api/places/offline', { signal }),
    apiFetch<CategoriesResponse>('/api/categories', { signal }),
  ]);
  if (index.userId !== user || stopped()) return null;
  // Kept until the end: once the cache is deleted, what is written through this reference goes nowhere.
  const cache = await caches.open(OFFLINE_CACHE);
  const before = (await (await cache.match(COPY_URL))?.json().catch(() => undefined)) as OfflineCopy | undefined;
  const known = new Map(before?.me.id === user ? before.places.map((p) => [p.place.id, p]) : []);
  const missing = index.items.filter((i) => known.get(i.id)?.version !== i.version).map((i) => i.id);
  for (let i = 0; i < missing.length; i += OFFLINE_DETAILS_MAX) {
    const ids = missing.slice(i, i + OFFLINE_DETAILS_MAX);
    for (const id of ids) known.delete(id);
    const { items } = await apiFetch<OfflineDetailsResponse>(`/api/places/offline/details?ids=${ids.join(',')}`, {
      signal,
    });
    for (const item of items) known.set(item.place.id, item);
  }
  const places = index.items.flatMap((i) => known.get(i.id) ?? []);
  // Lists past their 30 days must not be written again, even when they cannot be asked for.
  const old = before?.me.id === user && before.lists && !tooOld(before.lists.syncedAt) ? before.lists : undefined;
  const lists = await syncLists(user, old, signal);
  if (lists === null) return null;
  const copy: OfflineCopy = { me: { ...me, show2faReminder: false }, categories, places, ...(lists && { lists }) };
  if (stopped()) return null;
  await cache.put(COPY_URL, new Response(JSON.stringify(copy), { headers: { 'Content-Type': 'application/json' } }));
  if (stopped()) {
    // Deleted while this was being written: maybe before the cache above was opened.
    if (readStored().syncedAt === null) await caches.delete(OFFLINE_CACHE);
    return null;
  }
  const syncedAt = Date.now();
  setState({ syncedAt });

  const wanted = new Set(
    placesIn(copy).flatMap((p) => [...p.photos, ...p.visits.flatMap((v) => v.photos)].map((photo) => photo.thumbUrl)),
  );
  // The two images of the user that are always in sight.
  if (me.avatar.photoUrl) wanted.add(me.avatar.photoUrl);
  const { rating, ratingImage } = getPreferences();
  if (rating === 'custom' && ratingImage) wanted.add(ratingImageUrl(ratingImage));
  for (const request of await cache.keys()) {
    const { pathname, search } = new URL(request.url);
    if (pathname !== COPY_URL && !wanted.delete(pathname + search)) await cache.delete(request);
  }
  const queue = [...wanted];
  const next = async () => {
    for (let url = queue.pop(); url && !stopped(); url = queue.pop()) {
      const res = await fetch(url, { signal });
      if (res.ok) await cache.put(url, res);
    }
  };
  await Promise.all(Array.from({ length: PHOTOS_AT_ONCE }, next));
  return syncedAt;
}

export interface OfflineStatus {
  /** The browser or the server is out of reach. */
  offline: boolean;
  /** The device has a connection, but the server does not answer. */
  serverDown: boolean;
  /** …and the pages come from the copy: nothing can be changed. */
  readOnly: boolean;
  /** When the copy was made. */
  copiedAt: number | null;
}

export function useOffline(): OfflineStatus {
  const online = useOnline();
  const s = useSyncExternalStore(subscribe, getState);
  const offline = !online || s.reading;
  return { offline, serverDown: online && s.reading, readOnly: offline && hasCopy(s), copiedAt: s.syncedAt };
}

export const useReadOnly = () => useOffline().readOnly;

/** "oggi alle 14:20", "ieri alle 9:05", "il 3 dicembre alle 18:00". */
export function useCopyTime() {
  const { t, i18n } = useTranslation();
  return (at: number) => {
    const date = new Date(at);
    const midnight = new Date().setHours(0, 0, 0, 0);
    const time = new Intl.DateTimeFormat(i18n.language, { timeStyle: 'short' }).format(date);
    const daysAgo = Math.round((midnight - new Date(at).setHours(0, 0, 0, 0)) / 86_400_000);
    if (daysAgo <= 0) return t('offline.today', { time });
    if (daysAgo === 1) return t('offline.yesterday', { time });
    const day = new Intl.DateTimeFormat(i18n.language, { day: 'numeric', month: 'long' }).format(date);
    return t('offline.onDay', { day, time });
  };
}

/** The switch in Settings. */
export function useOfflineChoice(userId: string | undefined) {
  const { user, wipedAt } = useSyncExternalStore(subscribe, getState);
  return {
    on: userId !== undefined && user === userId,
    wipedAt,
    setOn: (on: boolean) => {
      // Whatever is there may be of the user who had it before.
      void forgetCopy();
      setState({ user: on && userId ? userId : null });
      // Asks the browser not to delete it to make room.
      if (on) void navigator.storage?.persist?.().catch(() => false);
    },
  };
}

/** Keeps the copy up to date while the app is open; every change to the places asks for it again (invalidatePlaces). */
export function useCopySync(me: Me | null | undefined) {
  const { on, wipedAt } = useOfflineChoice(me?.id);
  const { offline } = useOffline();
  return useQuery({
    // A new one after each deletion: what was synchronised before it is no longer there.
    queryKey: [...OFFLINE_KEY, me?.id, wipedAt],
    queryFn: ({ signal }) => syncCopy(me!, signal),
    enabled: on && !offline && me?.step === 'done' && offlineSupported(),
    staleTime: 5 * 60_000,
    refetchInterval: 15 * 60_000,
  });
}

/** While the copy answers: looks for the server, and once it is back asks it everything again. */
export function useOfflineProbe(): void {
  const qc = useQueryClient();
  const { reading } = useSyncExternalStore(subscribe, getState);
  useEffect(() => {
    if (!reading) return;
    let busy = false;
    const probe = async () => {
      if (busy) return;
      // The app left open for weeks: from here on it is like opening it without a copy.
      if (!hasCopy()) {
        await forgetCopy();
        void qc.resetQueries();
        return;
      }
      if (!navigator.onLine) return;
      busy = true;
      try {
        // Public and light; it says nothing about the session, which the queries then check.
        const res = await fetch('/api/auth/config', { signal: AbortSignal.timeout(PATIENCE_MS) });
        if (!res.headers.has(VERSION_HEADER)) return;
        setState({ reading: false });
        void qc.invalidateQueries();
      } catch {
        /* still nothing */
      } finally {
        busy = false;
      }
    };
    const now = () => void probe();
    const timer = setInterval(now, PROBE_MS);
    window.addEventListener('online', now);
    document.addEventListener('visibilitychange', now);
    return () => {
      clearInterval(timer);
      window.removeEventListener('online', now);
      document.removeEventListener('visibilitychange', now);
    };
  }, [reading, qc]);
}

/** Tests only. */
export function resetOfflineForTests(): void {
  state = null;
  for (const l of listeners) l();
}
