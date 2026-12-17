import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

/**
 * The server announces an update (X-App-Update on every API response) before it goes away for a few minutes.
 * Remembered here, and in sessionStorage for a reload, so that when the server stops answering the app shows
 * "update in progress" instead of "server unreachable". Without an announcement nothing changes: a server that
 * does not answer may just be down.
 */
const KEY = 'spuntino.serverUpdate';
/** Longer than any update (the root service gives up after 45 minutes). */
const ANNOUNCE_TTL_MS = 50 * 60_000;

export interface ServerUpdateState {
  /** The server said an update is coming or running. */
  announced: boolean;
  /** …and since then it has stopped answering. */
  updating: boolean;
}

const listeners = new Set<() => void>();
let announcedAt: number | null = read();
// After a reload only the memory of the announcement survives: the notice waits for the server to repeat it.
let state: ServerUpdateState = { announced: false, updating: false };

function read(): number | null {
  try {
    const at = Number(sessionStorage.getItem(KEY));
    return at > 0 && Date.now() - at < ANNOUNCE_TTL_MS ? at : null;
  } catch {
    return null;
  }
}

function set(next: Partial<ServerUpdateState>): void {
  const merged = { ...state, ...next };
  if (merged.announced === state.announced && merged.updating === state.updating) return;
  state = merged;
  for (const l of listeners) l();
}

function remember(at: number | null): void {
  announcedAt = at;
  try {
    if (at) sessionStorage.setItem(KEY, String(at));
    else sessionStorage.removeItem(KEY);
  } catch {
    // Private mode: remembered until the page is closed.
  }
}

/** An answer from Spuntino itself: the update header, or its absence (no update, or the update is over). */
export function noteServerAnswer(updateHeader: string | null): void {
  if (updateHeader === 'running') {
    if (announcedAt === null) remember(Date.now());
    set({ announced: true, updating: false });
  } else {
    if (announcedAt !== null) remember(null);
    set({ announced: false, updating: false });
  }
}

/** No answer, or one from the proxy in front of Spuntino (502/503/504 without its headers). */
export function noteServerUnreachable(): void {
  if (announcedAt !== null && Date.now() - announcedAt < ANNOUNCE_TTL_MS) set({ updating: true });
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function useServerUpdate(): ServerUpdateState {
  return useSyncExternalStore(subscribe, () => state);
}

/**
 * Follows the update the server announced: a notice while the app still works, then the "update in progress"
 * screen while the server is away; back, every query is fetched again (the new version may answer differently).
 * Returns true while that screen must be shown.
 */
export function useServerUpdateNotice(): boolean {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { announced, updating } = useServerUpdate();
  useEffect(() => {
    // Spuntino answered without the announcement: the update is over (or never started).
    if (!announced) {
      toast.dismiss('server-update');
      return;
    }
    toast.info(t('serverUpdate.announceTitle'), {
      id: 'server-update',
      description: t('serverUpdate.announceText'),
      duration: 15_000,
    });
  }, [announced, t]);
  const wasUpdating = useRef(updating);
  useEffect(() => {
    if (wasUpdating.current && !updating) void qc.invalidateQueries();
    wasUpdating.current = updating;
  }, [updating, qc]);
  return updating;
}

/** Tests only. */
export function resetServerUpdateForTests(): void {
  remember(null);
  state = { announced: false, updating: false };
  for (const l of listeners) l();
}
