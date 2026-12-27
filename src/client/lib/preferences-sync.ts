import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useEffect, useSyncExternalStore } from 'react';
import type { Me } from '@shared/auth';
import type { StoredPreferences } from '@shared/preferences';
import { ME_KEY, useMe } from './auth';
import {
  adoptPreferences,
  DEFAULT_PREFERENCES,
  getPreferences,
  onPreferencesChosen,
  usePreferences,
  type Preferences,
} from './preferences';
import { profileApi } from './profile';

/**
 * The same preferences on every device of the account. The device copy (localStorage) stays the one the app reads, so
 * a choice shows at once and also offline; here it is sent to the account, and the account's copy, which comes with
 * GET /me, is taken when nothing is waiting to be sent. The last choice made wins.
 */
const KEY = 'spuntino:prefs-sync';
const DELAY_MS = 600;

interface SyncState {
  /** Switched off on this device: its choices stay here. */
  off: boolean;
  /** Whose preferences this device has: the choices of one account are never sent to another. */
  user: string | null;
  /** A choice made here that the account does not have yet. */
  pending: boolean;
}
const START: SyncState = { off: false, user: null, pending: false };

const listeners = new Set<() => void>();
let state: SyncState | null = null;

function parse(raw: string | null): SyncState {
  try {
    const s = JSON.parse(raw ?? '{}') as Partial<SyncState> | null;
    return { off: s?.off === true, user: typeof s?.user === 'string' ? s.user : null, pending: s?.pending === true };
  } catch {
    return START;
  }
}

function getState(): SyncState {
  if (!state) {
    try {
      state = parse(localStorage.getItem(KEY));
    } catch {
      state = START;
    }
  }
  return state;
}

function setState(patch: Partial<SyncState>) {
  state = { ...getState(), ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    /* storage unavailable: still good for this visit */
  }
  for (const l of listeners) l();
}

function subscribe(onChange: () => void) {
  const onStorage = (e: StorageEvent) => {
    if (e.key !== KEY) return;
    state = parse(e.newValue);
    onChange();
  };
  listeners.add(onChange);
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener('storage', onStorage);
  };
}

/** What goes to the account: everything but the maps app, which depends on the device (Apple Maps on the iPhone). */
function shared(prefs: Preferences): StoredPreferences {
  const { maps: _device, ...rest } = prefs;
  return Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)) as StoredPreferences;
}
const same = (a: StoredPreferences, b: StoredPreferences) =>
  JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());

/** Whether this device follows the account, and the switch for it. */
export function useSyncChoice() {
  const { off } = useSyncExternalStore(subscribe, getState, () => START);
  return { on: !off, setOn: (on: boolean) => setState({ off: !on, pending: false }) };
}

async function send(qc: QueryClient, userId: string) {
  const sent = shared(getPreferences());
  // An answer of /me already on its way would bring the old copy back.
  await qc.cancelQueries({ queryKey: ME_KEY });
  await profileApi.savePreferences(sent);
  if (getState().user !== userId) return;
  // Something else may have been chosen meanwhile: that one still has to go.
  if (same(sent, shared(getPreferences()))) setState({ pending: false });
  qc.setQueryData<Me | null>(ME_KEY, (me) => (me?.id === userId ? { ...me, preferences: sent } : me));
}

/** Mounted once, for the signed-in app. */
export function usePreferencesSync() {
  const qc = useQueryClient();
  const { data: me, dataUpdatedAt } = useMe();
  const { off, pending } = useSyncExternalStore(subscribe, getState, () => START);
  const userId = me?.id;
  const saved = me?.preferences;
  const known = saved !== undefined;

  useEffect(() => {
    if (!userId || !known || off) return;
    return onPreferencesChosen(() => setState({ user: userId, pending: true }));
  }, [userId, known, off]);

  // Each answer of /me (app opened, back online, back to the tab) also tries again what could not be sent.
  useEffect(() => {
    if (!userId || saved === undefined || off) return;
    const now = getState();
    const mine = now.user === userId;
    if (mine && now.pending) return;
    if (saved) {
      adoptPreferences(saved);
      if (!mine || now.pending) setState({ user: userId, pending: false });
      return;
    }
    // The first device of the account to get here gives its choices, if it has any.
    const first = now.user === null && !same(shared(getPreferences()), shared(DEFAULT_PREFERENCES));
    if (!mine || first) setState({ user: userId, pending: first });
  }, [userId, saved, dataUpdatedAt, off]);

  const prefs = usePreferences();
  useEffect(() => {
    if (!userId || !known || off || !pending || getState().user !== userId) return;
    // Waits for the last of a quick series (dragging in the colour picker). Without network it stays pending.
    const timer = setTimeout(() => void send(qc, userId).catch(() => undefined), DELAY_MS);
    return () => clearTimeout(timer);
  }, [qc, userId, known, off, pending, prefs, dataUpdatedAt]);
}
