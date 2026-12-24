import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { initI18n } from '../../i18n';
import { apiError, calls, json, mockApi, openAt } from '../../test/harness';
import { MapPickerDialog } from './map-picker';
import { PlaceLookup } from './place-lookup';

beforeAll(() => {
  initI18n('it');
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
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

const SUGGESTION = {
  lat: 45.1,
  lng: 9.1,
  name: 'Da Suggerimento',
  label: 'Via Suggerita 1, Milano',
  address: 'Via Suggerita 1',
  city: 'Milano',
  kind: 'amenity:restaurant',
  cuisine: null,
  osm: 'N1',
};
const FOUND = { ...SUGGESTION, lat: 45.2, name: 'Da Ricerca', label: 'Via Cercata 2, Milano', osm: 'N2' };
const config = { tileUrl: '/t/{z}/{x}/{y}.png', attribution: 'OSM', geocodingEnabled: true, suggestEnabled: true };
const suggestApi = (extra: Parameters<typeof mockApi>[0] = {}) =>
  mockApi({
    'GET /api/map/config': () => json(config),
    'GET /api/geocode/suggest': () => json({ results: [SUGGESTION] }),
    'GET /api/geocode': () => json({ results: [FOUND] }),
    ...extra,
  });
/** Fake timers that still move on their own, and a user that moves them: the pauses are skipped, not slept. */
function fakeTime() {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  return userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
}
const elapse = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

function mountLookup() {
  const onPick = vi.fn();
  const view = render(
    <QueryClientProvider client={new QueryClient()}>
      <PlaceLookup label="Cerca" onPick={onPick} />
    </QueryClientProvider>,
  );
  return { onPick, ...view };
}
/** Types, waits for the suggestion and picks it. */
async function pickSuggestion(user: Pick<typeof userEvent, 'type' | 'click'> = userEvent) {
  await user.type(screen.getByRole('searchbox'), 'da mario');
  await user.click(await screen.findByRole('button', { name: /Da Suggerimento/ }));
}

describe('Place lookup: searching and suggestions', () => {
  it('a suggestion still waiting to be sent does not replace the results of the button', async () => {
    const user = fakeTime();
    const fetchMock = suggestApi();
    mountLookup();
    await waitFor(() => expect(calls(fetchMock, 'GET', '/api/map/config')).toHaveLength(1));
    await user.type(screen.getByRole('searchbox'), 'da mario{Enter}');
    expect(await screen.findByRole('button', { name: /Da Ricerca/ })).toBeInTheDocument();
    // Longer than the pause before a suggestion is asked.
    await elapse(2000);
    expect(screen.queryByRole('button', { name: /Da Suggerimento/ })).not.toBeInTheDocument();
    expect(calls(fetchMock, 'GET', '/api/geocode/suggest')).toHaveLength(0);
  });

  it('Escape closes the results from anywhere in them and returns to the field', async () => {
    suggestApi();
    mountLookup();
    const box = screen.getByRole('searchbox');
    await userEvent.type(box, 'da mario{Enter}');
    const result = await screen.findByRole('button', { name: /Da Ricerca/ });
    result.focus();
    await userEvent.keyboard('{Escape}');
    expect(result).not.toBeInTheDocument();
    expect(box).toHaveFocus();
    expect(box).toHaveValue('da mario');
  });

  it('a search started over a slower one keeps only its own answer', async () => {
    let n = 0;
    let releaseFirst = () => {};
    suggestApi({
      'GET /api/geocode': () =>
        ++n === 1
          ? new Promise<Response>((ok) => {
              releaseFirst = () => ok(json({ results: [SUGGESTION] }));
            })
          : json({ results: [FOUND] }),
    });
    mountLookup();
    await userEvent.type(screen.getByRole('searchbox'), 'da mario{Enter}{Enter}');
    expect(await screen.findByRole('button', { name: /Da Ricerca/ })).toBeInTheDocument();
    await act(async () => releaseFirst());
    expect(screen.queryByRole('button', { name: /Da Suggerimento/ })).not.toBeInTheDocument();
  });

  it('a long wait asked by the server is not waited for: the suggestion is used as it is', async () => {
    const fetchMock = suggestApi({
      'GET /api/geocode/details': () =>
        new Response(JSON.stringify({ error: { code: 'too_many_requests', message: 'x', requestId: 'r' } }), {
          status: 429,
          headers: { 'content-type': 'application/json', 'retry-after': '60' },
        }),
    });
    const { onPick } = mountLookup();
    await pickSuggestion();
    await waitFor(() => expect(onPick).toHaveBeenCalledWith(SUGGESTION), { timeout: 1500 });
    expect(calls(fetchMock, 'GET', '/api/geocode/details')).toHaveLength(1);
  });

  it('a short wait is waited for, then the details are asked once more', async () => {
    let n = 0;
    const fetchMock = suggestApi({
      'GET /api/geocode/details': () =>
        ++n === 1 ? apiError(429, 'too_many_requests') : json({ result: { ...SUGGESTION, cuisine: 'pizza' } }),
    });
    const { onPick } = mountLookup();
    await pickSuggestion();
    await waitFor(() => expect(onPick).toHaveBeenCalledWith({ ...SUGGESTION, cuisine: 'pizza' }), { timeout: 3000 });
    expect(calls(fetchMock, 'GET', '/api/geocode/details')).toHaveLength(2);
  });

  it('gone while waiting: nothing is picked and no second request starts', async () => {
    const user = fakeTime();
    const fetchMock = suggestApi({ 'GET /api/geocode/details': () => apiError(429, 'too_many_requests') });
    const { onPick, unmount } = mountLookup();
    await pickSuggestion(user);
    await waitFor(() => expect(calls(fetchMock, 'GET', '/api/geocode/details')).toHaveLength(1));
    unmount();
    await elapse(10_000);
    expect(onPick).not.toHaveBeenCalled();
    expect(calls(fetchMock, 'GET', '/api/geocode/details')).toHaveLength(1);
  });
});

describe('Place lookup inside the map dialog', () => {
  it('the first Escape closes the results, the second the dialog', async () => {
    suggestApi();
    const onOpenChange = vi.fn();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MapPickerDialog open onOpenChange={onOpenChange} config={config} start={null} onPick={vi.fn()} />
      </QueryClientProvider>,
    );
    await userEvent.type(screen.getByRole('searchbox'), 'da mario{Enter}');
    const result = await screen.findByRole('button', { name: /Da Ricerca/ });
    // Outside the search block, still inside the dialog.
    screen.getByRole('button', { name: 'Annulla' }).focus();
    await userEvent.keyboard('{Escape}');
    expect(result).not.toBeInTheDocument();
    expect(onOpenChange).not.toHaveBeenCalled();
    await userEvent.keyboard('{Escape}');
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
