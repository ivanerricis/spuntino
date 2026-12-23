import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { initI18n } from '../../i18n';
import { calls, json, mockApi, openAt } from '../../test/harness';

beforeAll(() => {
  initI18n('it');
});
afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, 'geolocation');
  Reflect.deleteProperty(navigator, 'permissions');
  window.history.pushState({}, '', '/');
});

const BUTTON = 'Mostra prima i più vicini a me';
const define = (key: 'geolocation' | 'permissions', value: unknown) =>
  Object.defineProperty(navigator, key, { configurable: true, value });

function position(outcome: 'found' | 'denied') {
  const getCurrentPosition = vi.fn((ok: PositionCallback, ko: PositionErrorCallback) =>
    outcome === 'found'
      ? ok({ coords: { latitude: 45.46427, longitude: 9.18951 } } as GeolocationPosition)
      : ko({ code: 1 } as GeolocationPositionError),
  );
  define('geolocation', { getCurrentPosition });
  return getCurrentPosition;
}
const permission = (state: PermissionState) => define('permissions', { query: () => Promise.resolve({ state }) });

/** Searches with Enter and returns the query string of the request. */
async function searchedWith() {
  const fetchMock = mockApi({ 'GET /api/geocode': () => json({ results: [] }) });
  openAt('/aggiungi');
  const box = await screen.findByRole('searchbox', { name: 'Cerca il locale' });
  return async () => {
    await userEvent.type(box, 'da mario{Enter}');
    await waitFor(() => expect(calls(fetchMock, 'GET', '/api/geocode')).toHaveLength(1));
    return new URL(String(calls(fetchMock, 'GET', '/api/geocode')[0]![0]), window.location.href).searchParams;
  };
}

describe('Place lookup: closest results first', () => {
  it('asks for the position only from the button, then sends it about 1 km precise', async () => {
    permission('prompt');
    const locate = position('found');
    const search = await searchedWith();
    const button = await screen.findByRole('button', { name: BUTTON });
    expect(locate).not.toHaveBeenCalled();
    await userEvent.click(button);
    expect(screen.queryByRole('button', { name: BUTTON })).not.toBeInTheDocument();
    const sent = await search();
    expect([sent.get('lat'), sent.get('lng')]).toEqual(['45.46', '9.19']);
  });

  it('uses it by itself when the browser already allows it', async () => {
    permission('granted');
    const locate = position('found');
    const search = await searchedWith();
    await waitFor(() => expect(locate).toHaveBeenCalledTimes(1));
    expect((await search()).get('lat')).toBe('45.46');
    expect(screen.queryByRole('button', { name: BUTTON })).not.toBeInTheDocument();
  });

  it('searches without it when refused, also on browsers that cannot tell the permission', async () => {
    const locate = position('denied');
    const search = await searchedWith();
    await userEvent.click(await screen.findByRole('button', { name: BUTTON }));
    expect(locate).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: BUTTON })).not.toBeInTheDocument();
    expect((await search()).has('lat')).toBe(false);
  });
});
