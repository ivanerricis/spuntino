import { useSyncExternalStore } from 'react';

/**
 * The restore being waited for. It lives outside React's tree (and in sessionStorage, for a reload) because
 * the restore signs everybody out: the admin page unmounts, the wait must not.
 */
const KEY = 'spuntino.restore';
const listeners = new Set<() => void>();

function read(): string | null {
  try {
    return sessionStorage.getItem(KEY);
  } catch {
    return null;
  }
}

let current: string | null = read();

function set(id: string | null): void {
  current = id;
  try {
    if (id) sessionStorage.setItem(KEY, id);
    else sessionStorage.removeItem(KEY);
  } catch {
    // Private mode: the wait still works until the page is closed.
  }
  for (const l of listeners) l();
}

export const startRestoreWatch = (id: string) => set(id);
export const stopRestoreWatch = () => set(null);

export function useRestoreWatch(): string | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
    () => null,
  );
}
