import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Me } from '@shared/auth';
import { ME } from '../test/harness';
import { ME_KEY } from './auth';
import { getPreferences, resetPreferences, setPreferences } from './preferences';
import { usePreferencesSync, useSyncChoice } from './preferences-sync';
import { profileApi } from './profile';

const save = vi.spyOn(profileApi, 'savePreferences');

/** The app open for an account whose /me says these preferences. */
function open(preferences: Me['preferences'], id = ME.id) {
  const qc = new QueryClient();
  const me = (p: Me['preferences']): Me => ({ ...ME, id, ...(p === undefined ? {} : { preferences: p }) });
  qc.setQueryData(ME_KEY, me(preferences));
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
  const view = renderHook(
    () => {
      usePreferencesSync();
      return useSyncChoice();
    },
    { wrapper },
  );
  return { ...view, qc, answer: (p: Me['preferences']) => act(() => void qc.setQueryData(ME_KEY, me(p))) };
}
/** Forgets the choice of this device, as on a new one. */
function newDevice() {
  localStorage.clear();
  window.dispatchEvent(new StorageEvent('storage', { key: 'spuntino:prefs-sync', newValue: null }));
}
const settle = () => act(() => new Promise((r) => setTimeout(r, 750)));

beforeEach(() => {
  save.mockReset().mockResolvedValue(undefined);
  resetPreferences();
  const { unmount } = open(undefined);
  newDevice();
  unmount();
});
afterEach(() => resetPreferences());

it('takes the choices of the account, but keeps the maps app of the device', async () => {
  setPreferences({ maps: 'apple', theme: 'rosa' });
  open({ theme: 'nero', navSecond: 'map', maps: 'waze', text: 'enormous' });
  expect(getPreferences()).toMatchObject({ theme: 'nero', navSecond: 'map', maps: 'apple', text: 'md' });
  await settle();
  expect(save).not.toHaveBeenCalled();
});

it('sends the last of a series of choices, once, without the maps app', async () => {
  const { qc } = open({ theme: 'nero' });
  act(() => setPreferences({ theme: 'rosa' }));
  act(() => setPreferences({ theme: 'menta', maps: 'osm' }));
  await settle();
  expect(save).toHaveBeenCalledTimes(1);
  expect(save.mock.calls[0]![0]).toMatchObject({ theme: 'menta' });
  expect(save.mock.calls[0]![0]).not.toHaveProperty('maps');
  expect(qc.getQueryData<Me>(ME_KEY)?.preferences).toMatchObject({ theme: 'menta' });
});

it('a choice made offline is not lost: it is sent at the next answer, instead of taking the old copy', async () => {
  save.mockRejectedValueOnce(new TypeError('offline'));
  const { answer } = open({ theme: 'nero' });
  act(() => setPreferences({ theme: 'rosa' }));
  await settle();
  expect(save).toHaveBeenCalledTimes(1);
  answer({ theme: 'nero' });
  expect(getPreferences().theme).toBe('rosa');
  await waitFor(() => expect(save).toHaveBeenCalledTimes(2), { timeout: 2000 });
});

it('the first device gives its choices to the account; one with the defaults leaves the place to the next', async () => {
  const first = open(null);
  await settle();
  expect(save).not.toHaveBeenCalled();
  act(() => newDevice());
  first.unmount();
  setPreferences({ theme: 'crema' });
  open(null);
  await settle();
  expect(save.mock.calls[0]![0]).toMatchObject({ theme: 'crema' });
});

it('never sends the choices of one account to another', async () => {
  save.mockRejectedValue(new TypeError('offline'));
  const first = open({ theme: 'nero' });
  act(() => setPreferences({ theme: 'rosa' }));
  await settle();
  first.unmount();
  save.mockReset().mockResolvedValue(undefined);
  open(null, 'someone-else');
  await settle();
  expect(save).not.toHaveBeenCalled();
});

it('switched off, the device keeps its own; switched on again, it goes back to those of the account', async () => {
  const { result, answer } = open({ theme: 'nero' });
  act(() => result.current.setOn(false));
  expect(result.current.on).toBe(false);
  act(() => setPreferences({ theme: 'rosa' }));
  answer({ theme: 'menta' });
  await settle();
  expect(save).not.toHaveBeenCalled();
  expect(getPreferences().theme).toBe('rosa');
  act(() => result.current.setOn(true));
  expect(getPreferences().theme).toBe('menta');
});
