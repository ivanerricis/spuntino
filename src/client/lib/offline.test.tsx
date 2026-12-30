import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Me } from '@shared/auth';
import { VERSION_HEADER } from '@shared/constants';
import type { OfflineList } from '@shared/offline';
import type { PlaceDto } from '@shared/places';
import { toast } from 'sonner';
import { NeedsServer, OfflineNotice, OfflineToasts, OnlinePage } from '@/components/offline';
import { AppShell } from '@/components/app-shell';
import { Avatar } from '@/components/avatar';
import { TooltipProvider } from '@/components/ui/tooltip';
import { PlaceDetailPage } from '@/routes/place-detail';
import { SettingsPage } from '@/routes/settings';
import { initI18n } from '@/i18n';
import { ME_KEY, fetchMe, signedOut } from './auth';
import {
  COPY_MAX_AGE_MS,
  cleanUpCopy,
  forgetCopy,
  NotInCopyError,
  OFFLINE_CACHE,
  resetOfflineForTests,
  syncCopy,
  useOfflineChoice,
  useOfflineProbe,
  useReadOnly,
} from './offline';
import { categoriesApi } from './categories';
import { listsApi } from './lists';
import { placesApi } from './places';
import { setPreferences } from './preferences';

/** Cache Storage, which jsdom does not have: a deleted cache keeps taking writes nobody sees, as in browsers. */
class FakeCache {
  entries = new Map<string, Response>();
  key = (r: string | Request) => new URL(typeof r === 'string' ? r : r.url, location.origin).href;
  match = async (r: string | Request) => this.entries.get(this.key(r))?.clone();
  async put(r: string | Request, res: Response) {
    this.entries.set(this.key(r), res);
  }
  delete = async (r: string | Request) => this.entries.delete(this.key(r));
  keys = async () => [...this.entries.keys()].map((url) => new Request(url));
}
const stores = new Map<string, FakeCache>();
const fakeCaches = {
  open: async (name: string) => stores.get(name) ?? stores.set(name, new FakeCache()).get(name)!,
  delete: async (name: string) => stores.delete(name),
};
const kept = () => [...(stores.get(OFFLINE_CACHE)?.entries.keys() ?? [])].map((u) => u.replace(location.origin, ''));

const ME = {
  id: 'u1',
  username: 'gio',
  step: 'done',
  show2faReminder: true,
  avatar: { kind: 'photo', illustration: null, photoUrl: '/api/profile/avatar/photo?v=1' },
  preferences: { theme: 'light' },
} as unknown as Me;
const photo = (id: string) => ({
  id,
  width: 1,
  height: 1,
  url: `/api/photos/${id}`,
  thumbUrl: `/api/photos/${id}?size=thumb`,
});
const place = (id: string, name: string, photos: string[] = []): PlaceDto => ({
  id,
  name,
  categoryId: 'c1',
  status: 'to_visit',
  rating: null,
  visitCount: 0,
  lastVisitedOn: null,
  notes: null,
  address: null,
  city: 'Bari',
  mapUrl: null,
  phone: null,
  website: null,
  tags: ['Mare'],
  coords: null,
  photos: photos.map(photo),
  visits: [],
  spending: [],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  deletedAt: null,
});

const listOfCopy = (id: string, name: string): OfflineList => ({
  id,
  name,
  isOwner: true,
  shareOpinions: false,
  members: [
    { userId: 'u1', name: 'Gio', avatar: { kind: 'initials', illustration: null, photoUrl: null }, isOwner: true },
  ],
  places: [
    {
      id: `${id}-r1`,
      name: 'Molo',
      categoryId: 'c1',
      address: null,
      city: 'Bari',
      mapUrl: null,
      phone: null,
      website: null,
      coords: null,
      addedBy: null,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      myPlaceId: 'p1',
    },
  ],
});

let server: Map<string, { version: string; place: PlaceDto }>;
let listServer: Map<string, { version: string; list: OfflineList }>;
/** How the lists part of the server answers. */
let lists: 'up' | 'index fails' | 'details fail' | 'details empty' | 'signed out' | 'somebody else';
let mode: 'up' | 'down' | 'proxy' | 'signedOut';
let userId: string;
let asked: string[];
const headers = { [VERSION_HEADER]: __APP_VERSION__, 'Content-Type': 'application/json' };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });

const answer = vi.fn(async (input: RequestInfo | URL) => {
  const url = new URL(String(input), location.origin);
  asked.push(url.pathname + url.search);
  if (mode === 'down') throw new TypeError('Failed to fetch');
  if (mode === 'proxy') return new Response('Bad gateway', { status: 502 });
  if (mode === 'signedOut') return json({ error: { code: 'unauthorized', message: '' } }, 401);
  if (url.pathname.startsWith('/api/lists/offline')) {
    if (lists === 'signed out') return json({ error: { code: 'unauthorized', message: '' } }, 401);
    if (url.pathname === '/api/lists/offline') {
      if (lists === 'index fails') return json({ error: { code: 'internal', message: '' } }, 500);
      return json({
        userId: lists === 'somebody else' ? 'u2' : userId,
        items: [...listServer.values()].map(({ version, list }) => ({ id: list.id, version })),
      });
    }
    if (lists === 'details fail') throw new TypeError('Failed to fetch');
    const ids = url.searchParams.get('ids')!.split(',');
    return json({ items: lists === 'details empty' ? [] : ids.flatMap((id) => listServer.get(id) ?? []) });
  }
  switch (url.pathname) {
    case '/api/auth/me':
      return json({ ...ME, id: userId });
    case '/api/places/offline':
      return json({ userId, items: [...server.values()].map(({ version, place: p }) => ({ id: p.id, version })) });
    case '/api/places/offline/details': {
      const ids = url.searchParams.get('ids')!.split(',');
      return json({ items: ids.flatMap((id) => server.get(id) ?? []) });
    }
    case '/api/categories':
      return json({ categories: [{ id: 'c1', parentId: 'm1' }] });
    default:
      return url.pathname.startsWith('/api/photos/') || url.pathname.startsWith('/api/profile/')
        ? new Response('img')
        : json({ items: [], total: 0, counts: { toVisit: 0, visited: 0 } });
  }
});

const never = () => new AbortController().signal;
const switchOn = () => {
  localStorage.setItem('spuntino:offline', JSON.stringify({ user: 'u1', syncedAt: null, wipedAt: 0 }));
  resetOfflineForTests();
};
const stored = () => JSON.parse(localStorage.getItem('spuntino:offline') ?? '{}') as Record<string, unknown>;

beforeEach(() => {
  initI18n('it');
  localStorage.clear();
  stores.clear();
  server = new Map([
    ['p1', { version: '1', place: place('p1', 'Molo', ['a']) }],
    ['p2', { version: '1', place: place('p2', 'Aurora', ['b']) }],
  ]);
  listServer = new Map([
    ['l1', { version: '1', list: listOfCopy('l1', 'Noi due') }],
    ['l2', { version: '1', list: listOfCopy('l2', 'Gita') }],
  ]);
  lists = 'up';
  mode = 'up';
  userId = 'u1';
  asked = [];
  vi.stubGlobal('caches', fakeCaches);
  vi.stubGlobal('fetch', answer);
  Object.defineProperty(navigator, 'serviceWorker', { value: {}, configurable: true });
  resetOfflineForTests();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, 'serviceWorker');
  resetOfflineForTests();
});

describe('copy on the device', () => {
  it('is not made, and answers nothing, until the user switches it on', async () => {
    expect(await syncCopy(ME, never())).toBeNull();
    expect(asked).toEqual([]);
    mode = 'down';
    await expect(placesApi.list({})).rejects.toThrow(TypeError);
  });

  it('keeps texts and small photos, then asks only for what changed', async () => {
    switchOn();
    await syncCopy(ME, never());
    expect(kept().sort()).toEqual([
      '/api/photos/a?size=thumb',
      '/api/photos/b?size=thumb',
      '/api/profile/avatar/photo?v=1',
      '/offline-copy.json',
    ]);

    asked = [];
    server.set('p1', { version: '2', place: place('p1', 'Molo nuovo', ['c']) });
    server.delete('p2');
    await syncCopy(ME, never());
    expect(asked).toEqual([
      '/api/places/offline',
      '/api/categories',
      '/api/places/offline/details?ids=p1',
      '/api/lists/offline',
      '/api/photos/c?size=thumb',
    ]);
    expect(kept()).not.toContain('/api/photos/a?size=thumb');
    expect(kept()).not.toContain('/api/photos/b?size=thumb');
    mode = 'down';
    expect((await placesApi.list({})).items.map((p) => p.name)).toEqual(['Molo nuovo']);
  });

  it.each(['down', 'proxy'] as const)('answers when the server is %s, for every list and detail', async (how) => {
    switchOn();
    await syncCopy(ME, never());
    mode = how;
    expect((await placesApi.list({ q: 'auro' })).items.map((p) => p.name)).toEqual(['Aurora']);
    asked = [];
    expect((await placesApi.get('p1')).name).toBe('Molo');
    expect(await placesApi.cities()).toEqual({ cities: ['Bari'] });
    expect(await placesApi.tags()).toEqual({ tags: ['Mare'] });
    expect(await placesApi.top()).toEqual({ items: [] });
    expect((await categoriesApi.list()).categories.map((c) => c.id)).toEqual(['c1']);
    await expect(placesApi.get('other')).rejects.toThrow(NotInCopyError);
    // After the first failure it no longer waits for the server.
    expect(asked).toEqual([]);
  });

  it('keeps the image chosen for the rating, which is in every list', async () => {
    switchOn();
    setPreferences({ rating: 'custom', ratingImage: '0123456789abcdef0123456789abcdef' });
    await syncCopy(ME, never());
    expect(kept().filter((url) => url.startsWith('/api/profile/rating-image'))).toHaveLength(1);
  });

  it('an error of the server is an answer: the copy stays out of it', async () => {
    switchOn();
    await syncCopy(ME, never());
    mode = 'signedOut';
    await expect(placesApi.list({})).rejects.toMatchObject({ status: 401 });
  });

  it('opens the app without the server, with the preferences of the device', async () => {
    switchOn();
    await syncCopy(ME, never());
    setPreferences({ theme: 'dark' });
    mode = 'down';
    const me = await fetchMe(new QueryClient());
    expect(me).toMatchObject({ id: 'u1', show2faReminder: false, preferences: { theme: 'dark' } });
    // With the app already open, what it has stays.
    const qc = new QueryClient();
    qc.setQueryData(ME_KEY, ME);
    expect(await fetchMe(qc)).toBe(ME);
  });
});

describe('the shared lists in the copy', () => {
  type Copy = { lists?: { syncedAt: number; items: { version: string; list: OfflineList }[] } };
  const copy = async () => (await (await stores.get(OFFLINE_CACHE)!.match('/offline-copy.json'))!.json()) as Copy;
  const names = async () => (await copy()).lists?.items.map((i) => i.list.name);
  const askedForLists = () => asked.filter((url) => url.startsWith('/api/lists'));
  beforeEach(() => switchOn());

  it('keeps them, then asks only for what changed and drops the ones gone', async () => {
    await syncCopy(ME, never());
    expect(askedForLists()).toEqual(['/api/lists/offline', '/api/lists/offline/details?ids=l1,l2']);
    expect(await names()).toEqual(['Noi due', 'Gita']);

    asked = [];
    listServer.set('l1', { version: '2', list: listOfCopy('l1', 'Noi tre') });
    listServer.delete('l2');
    await syncCopy(ME, never());
    expect(askedForLists()).toEqual(['/api/lists/offline', '/api/lists/offline/details?ids=l1']);
    expect(await names()).toEqual(['Noi tre']);
  });

  it('answers for them without the server, with the opinions from my own places', async () => {
    server.get('p1')!.place = { ...place('p1', 'Molo'), status: 'visited', rating: 4, visitCount: 1 };
    await syncCopy(ME, never());
    mode = 'down';
    expect(await listsApi.index()).toMatchObject({
      fromCopy: true,
      invites: [],
      lists: [
        { name: 'Gita', triedCount: 1 },
        { name: 'Noi due', triedCount: 1 },
      ],
    });
    expect(await listsApi.detail('l1')).toMatchObject({ fromCopy: true, name: 'Noi due', placeCount: 1 });
    expect((await listsApi.places('l1')).items[0]).toMatchObject({ tried: true, myPlaceId: 'p1' });
    expect(await listsApi.place('l1', 'l1-r1')).toMatchObject({ fromCopy: true, name: 'Molo' });
    await expect(listsApi.detail('l9')).rejects.toThrow(NotInCopyError);
    await expect(listsApi.places('l9')).rejects.toThrow(NotInCopyError);
    await expect(listsApi.place('l1', 'nope')).rejects.toThrow(NotInCopyError);
  });

  it('reads a copy made by 1.12, without lists, and adds them later', async () => {
    lists = 'index fails';
    await syncCopy(ME, never());
    expect(await copy()).not.toHaveProperty('lists');
    mode = 'down';
    expect((await placesApi.list({})).total).toBe(2);
    await expect(listsApi.index()).rejects.toThrow(NotInCopyError);
    await expect(listsApi.detail('l1')).rejects.toThrow(NotInCopyError);
    mode = 'up';
    lists = 'up';
    await syncCopy(ME, never());
    expect(await names()).toEqual(['Noi due', 'Gita']);
  });

  it('saves my places when the lists cannot be had, keeping the lists of before', async () => {
    await syncCopy(ME, never());
    lists = 'index fails';
    server.set('p1', { version: '2', place: place('p1', 'Molo nuovo') });
    await syncCopy(ME, never());
    expect(await names()).toEqual(['Noi due', 'Gita']);
    mode = 'down';
    expect((await placesApi.get('p1')).name).toBe('Molo nuovo');
  });

  it('with the details failing, drops the lists left and keeps the changed one as it was', async () => {
    await syncCopy(ME, never());
    listServer.set('l1', { version: '2', list: listOfCopy('l1', 'Noi tre') });
    listServer.delete('l2');
    listServer.set('l3', { version: '1', list: listOfCopy('l3', 'Nuova') });
    lists = 'details fail';
    await syncCopy(ME, never());
    expect(await names()).toEqual(['Noi due']);
    // Asked again the next time.
    lists = 'up';
    await syncCopy(ME, never());
    expect(await names()).toEqual(['Noi tre', 'Nuova']);
  });

  it('drops a list left between the two answers', async () => {
    await syncCopy(ME, never());
    listServer.set('l1', { version: '2', list: listOfCopy('l1', 'Noi tre') });
    lists = 'details empty';
    await syncCopy(ME, never());
    expect(await names()).toEqual(['Gita']);
  });

  it('writes nothing for another user, or once the session has ended', async () => {
    lists = 'somebody else';
    expect(await syncCopy(ME, never())).toBeNull();
    expect(kept()).toEqual([]);
    lists = 'signed out';
    await expect(syncCopy(ME, never())).rejects.toMatchObject({ status: 401 });
    expect(kept()).toEqual([]);
  });

  it('writes nothing after "Esci" while the lists were on their way', async () => {
    const original = answer.getMockImplementation()!;
    answer.mockImplementation(async (input) => {
      if (String(input).startsWith('/api/lists/offline/details')) await forgetCopy();
      return original(input);
    });
    expect(await syncCopy(ME, never())).toBeNull();
    answer.mockImplementation(original);
    expect(stores.has(OFFLINE_CACHE)).toBe(false);
  });

  it('an interrupted synchronisation is not taken for a server without lists', async () => {
    const running = new AbortController();
    const original = answer.getMockImplementation()!;
    answer.mockImplementation(async (input) => {
      if (String(input) === '/api/lists/offline') {
        running.abort();
        throw new DOMException('aborted', 'AbortError');
      }
      return original(input);
    });
    await expect(syncCopy(ME, running.signal)).rejects.toThrow('aborted');
    answer.mockImplementation(original);
    expect(kept()).toEqual([]);
  });

  it('forgets lists not confirmed for 30 days, keeping the places', async () => {
    await syncCopy(ME, never());
    lists = 'index fails';
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + COPY_MAX_AGE_MS - 1000);
    await syncCopy(ME, never());
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 5000);
    mode = 'down';
    expect((await placesApi.list({})).total).toBe(2);
    await expect(listsApi.index()).rejects.toThrow(NotInCopyError);
    // Nor are they written again.
    mode = 'up';
    await syncCopy(ME, never());
    expect(await copy()).not.toHaveProperty('lists');
    vi.restoreAllMocks();
  });
});

describe('forgetting the copy', () => {
  beforeEach(async () => {
    switchOn();
    await syncCopy(ME, never());
    expect(stores.has(OFFLINE_CACHE)).toBe(true);
  });
  const gone = () => {
    expect(stores.has(OFFLINE_CACHE)).toBe(false);
    expect(stored().syncedAt).toBeNull();
  };

  it('on "Esci", keeping the choice for when the same user is back', async () => {
    signedOut(new QueryClient());
    await waitFor(gone);
    expect(stored().user).toBe('u1');
    mode = 'down';
    await expect(placesApi.list({})).rejects.toThrow(TypeError);
  });

  it('when the session has ended while the app was closed', async () => {
    mode = 'signedOut';
    expect(await fetchMe(new QueryClient())).toBeNull();
    await waitFor(gone);
  });

  it('when somebody else signs in', async () => {
    userId = 'u2';
    await fetchMe(new QueryClient());
    await waitFor(gone);
  });

  it.each([
    ['after 30 days', COPY_MAX_AGE_MS + 1000],
    ['with a date in the future', -3 * 86_400_000],
  ])('%s', async (_, later) => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + later);
    mode = 'down';
    await expect(placesApi.list({})).rejects.toThrow(TypeError);
    cleanUpCopy();
    await waitFor(gone);
    vi.restoreAllMocks();
  });

  it('when the browser has thrown it away', async () => {
    stores.clear();
    mode = 'down';
    await expect(placesApi.list({})).rejects.toThrow(TypeError);
    expect(stored().syncedAt).toBeNull();
  });

  it('a synchronisation under way does not bring it back', async () => {
    server.set('p1', { version: '9', place: place('p1', 'Tardi', ['z']) });
    const running = syncCopy(ME, never());
    await forgetCopy();
    expect(await running).toBeNull();
    gone();
  });

  it('nor when "Esci" was in another tab', async () => {
    const running = syncCopy(ME, never());
    localStorage.setItem('spuntino:offline', JSON.stringify({ user: 'u1', syncedAt: null, wipedAt: 5 }));
    stores.clear();
    expect(await running).toBeNull();
    expect(kept()).toEqual([]);
  });

  it('nor when "Esci" in another tab comes while the copy is being written', async () => {
    const put = vi.spyOn(FakeCache.prototype, 'put').mockImplementationOnce(async () => {
      localStorage.setItem('spuntino:offline', JSON.stringify({ user: 'u1', syncedAt: null, wipedAt: 5 }));
    });
    expect(await syncCopy(ME, never())).toBeNull();
    put.mockRestore();
    gone();
  });

  it('nor with the places of another session', async () => {
    userId = 'u2';
    expect(await syncCopy(ME, never())).toBeNull();
  });
});

describe('screens', () => {
  function Probe() {
    useOfflineProbe();
    return <p>{useReadOnly() ? 'sola lettura' : 'normale'}</p>;
  }
  function Choice() {
    const { on, setOn } = useOfflineChoice('u1');
    return <button onClick={() => setOn(!on)}>{on ? 'accesa' : 'spenta'}</button>;
  }
  const show = (ui: React.ReactNode, qc = new QueryClient()) =>
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>{ui}</MemoryRouter>
      </QueryClientProvider>,
    );
  const goOffline = async () => {
    switchOn();
    await syncCopy(ME, never());
    mode = 'down';
    await placesApi.list({});
  };

  it('a button that needs the server stays, and says why it does nothing', async () => {
    await goOffline();
    const run = vi.fn();
    show(
      <NeedsServer>
        <button onClick={run}>Modifica</button>
      </NeedsServer>,
    );
    const button = screen.getByRole('button', { name: 'Modifica' });
    expect(button).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(button);
    expect(run).not.toHaveBeenCalled();
  });

  it('the notice tells when the copy is from', async () => {
    await goOffline();
    show(<OfflineNotice />);
    expect(screen.getByText(/puoi solo leggere/)).toBeInTheDocument();
    expect(screen.getByText(/Dati aggiornati oggi alle/)).toBeInTheDocument();
  });

  it.each([
    [1, /Dati aggiornati ieri alle/],
    [5, /Dati aggiornati il \d+ \S+ alle/],
  ])('and %i days later its day', async (days, text) => {
    await goOffline();
    vi.spyOn(Date, 'now').mockReturnValue(Date.now());
    vi.useFakeTimers({ now: Date.now() + days * 86_400_000, toFake: ['Date'] });
    show(<OfflineNotice />);
    expect(screen.getByText(text)).toBeInTheDocument();
    vi.restoreAllMocks();
  });

  it('a page outside the copy waits for the connection, one already open stays', async () => {
    await goOffline();
    vi.useFakeTimers();
    show(
      <>
        <Probe />
        <OnlinePage>
          <p>modulo</p>
        </OnlinePage>
      </>,
    );
    expect(screen.getByText('sola lettura')).toBeInTheDocument();
    expect(screen.queryByText('modulo')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Qui serve la connessione' })).toBeInTheDocument();
    // Still nothing, then the server is back.
    await act(() => vi.advanceTimersByTimeAsync(15_000));
    expect(screen.getByText('sola lettura')).toBeInTheDocument();
    mode = 'up';
    await act(() => vi.advanceTimersByTimeAsync(15_000));
    expect(screen.getByText('normale')).toBeInTheDocument();
    expect(screen.getByText('modulo')).toBeInTheDocument();
  });

  it('an app left open past the 30 days lets the copy go', async () => {
    await goOffline();
    vi.useFakeTimers();
    const qc = new QueryClient();
    const reset = vi.spyOn(qc, 'resetQueries');
    show(<Probe />, qc);
    vi.setSystemTime(Date.now() + COPY_MAX_AGE_MS + 1000);
    await act(() => vi.advanceTimersByTimeAsync(15_000));
    expect(reset).toHaveBeenCalled();
    expect(stores.has(OFFLINE_CACHE)).toBe(false);
  });

  it('the switch turns it on for this user, and off deletes the copy even without the server', async () => {
    await goOffline();
    show(<Choice />);
    fireEvent.click(screen.getByRole('button', { name: 'accesa' }));
    expect(screen.getByRole('button', { name: 'spenta' })).toBeInTheDocument();
    await waitFor(() => expect(stores.has(OFFLINE_CACHE)).toBe(false));
    expect(stored().user).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'spenta' }));
    expect(stored().user).toBe('u1');
  });

  it('in Settings: ready once saved, and again after switching it off and on', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qc.setQueryData(ME_KEY, ME);
    show(<SettingsPage />, qc);
    const option = screen.getByRole('switch', { name: 'Leggi senza rete' });
    for (let i = 0; i < 2; i++) {
      fireEvent.click(option);
      expect(await screen.findByText(/Pronto: aggiornato oggi alle/)).toBeInTheDocument();
      expect(kept()).toContain('/offline-copy.json');
      fireEvent.click(option);
      await waitFor(() => expect(stores.has(OFFLINE_CACHE)).toBe(false));
      expect(screen.queryByText(/Pronto/)).toBeNull();
    }
  });

  it('in Settings: says when it could not save them, and when the browser cannot', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qc.setQueryData(ME_KEY, ME);
    mode = 'proxy';
    const { unmount } = show(<SettingsPage />, qc);
    fireEvent.click(screen.getByRole('switch', { name: 'Leggi senza rete' }));
    // useMe and the synchronisation retry once.
    expect(await screen.findByText(/Non sono riuscito a salvarli/, {}, { timeout: 5000 })).toBeInTheDocument();
    unmount();
    Reflect.deleteProperty(navigator, 'serviceWorker');
    show(<SettingsPage />, qc);
    expect(screen.getByRole('switch', { name: 'Leggi senza rete' })).toBeDisabled();
    expect(screen.getByText(/serve l'indirizzo sicuro/)).toBeInTheDocument();
  });

  it('from an open page to another one without a connection: the second one waits', async () => {
    const pages = (name: string) => (
      <OnlinePage key={name}>
        <p>{name}</p>
      </OnlinePage>
    );
    const wrap = (ui: React.ReactNode) => <MemoryRouter>{ui}</MemoryRouter>;
    const { rerender } = render(wrap(pages('traguardi')));
    expect(screen.getByText('traguardi')).toBeInTheDocument();
    await act(goOffline);
    expect(screen.getByText('traguardi')).toBeInTheDocument();
    rerender(wrap(pages('profilo')));
    expect(screen.queryByText('profilo')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Qui serve la connessione' })).toBeInTheDocument();
  });

  it('with only the server down, links to other sites still work', async () => {
    await goOffline();
    show(
      <>
        <NeedsServer internet>
          <a href="https://example.test">Sito</a>
        </NeedsServer>
        <NeedsServer>
          <a href="/x">Modifica</a>
        </NeedsServer>
        <OfflineNotice />
      </>,
    );
    expect(screen.getByRole('link', { name: 'Sito' })).not.toHaveAttribute('aria-disabled');
    expect(screen.getByRole('link', { name: 'Modifica' })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByText(/Il server non risponde: puoi solo leggere/)).toBeInTheDocument();
  });

  it('a message when the connection goes, not for a moment, and one when it is back', async () => {
    const online = vi.spyOn(navigator, 'onLine', 'get');
    const change = (value: boolean) =>
      act(() => {
        online.mockReturnValue(value);
        window.dispatchEvent(new Event(value ? 'online' : 'offline'));
      });
    vi.useFakeTimers();
    const warning = vi.spyOn(toast, 'warning');
    const success = vi.spyOn(toast, 'success');
    show(<OfflineToasts />);
    change(false);
    await act(() => vi.advanceTimersByTimeAsync(500));
    change(true);
    await act(() => vi.advanceTimersByTimeAsync(3000));
    expect(warning).not.toHaveBeenCalled();
    expect(success).not.toHaveBeenCalled();
    change(false);
    await act(() => vi.advanceTimersByTimeAsync(1500));
    expect(warning).toHaveBeenCalledWith(
      'Sei offline',
      expect.objectContaining({ description: 'Quello che salvi parte quando torna la connessione.' }),
    );
    change(true);
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(success).toHaveBeenCalledWith('Di nuovo online', expect.anything());
    vi.restoreAllMocks();
  });

  it('"Esci" in another tab ends the reading here too', async () => {
    await goOffline();
    show(<Probe />);
    expect(screen.getByText('sola lettura')).toBeInTheDocument();
    localStorage.setItem('spuntino:offline', JSON.stringify({ user: 'u1', syncedAt: null, wipedAt: 5 }));
    act(() => void window.dispatchEvent(new StorageEvent('storage', { key: 'altro' })));
    expect(screen.getByText('sola lettura')).toBeInTheDocument();
    act(() => void window.dispatchEvent(new StorageEvent('storage', { key: 'spuntino:offline' })));
    expect(screen.getByText('normale')).toBeInTheDocument();
  });

  it('with the server down the messages say so, also on a button that needs it', async () => {
    await goOffline();
    vi.useFakeTimers();
    const warning = vi.spyOn(toast, 'warning');
    show(
      <TooltipProvider>
        <AppShell>
          <p>pagina</p>
        </AppShell>
      </TooltipProvider>,
    );
    expect(screen.getByTestId('status-region')).toHaveTextContent('Il server non risponde: puoi solo leggere');
    await act(() => vi.advanceTimersByTimeAsync(1500));
    expect(warning).toHaveBeenCalledWith(
      'Il server non risponde',
      expect.objectContaining({ description: expect.stringContaining('Puoi leggere i tuoi luoghi') as string }),
    );
    for (const add of screen.getAllByRole('link', { name: 'Aggiungi' })) {
      expect(add).toHaveAttribute('aria-disabled', 'true');
    }
    vi.restoreAllMocks();
  });

  it.each([
    ['p1', /Bussare/],
    ['other', /non è tra quelli salvati sul dispositivo/],
  ])('the page of place %s without a connection', async (id, text) => {
    server.set('p1', {
      version: '1',
      place: { ...place('p1', 'Molo'), notes: 'Bussare', mapUrl: 'https://maps.test' },
    });
    await goOffline();
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={[`/luoghi/${id}`]}>
          <Routes>
            <Route path="luoghi/:id" element={<PlaceDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByText(text)).toBeInTheDocument();
  });

  it('a profile photo that does not load leaves the initials', () => {
    const { container } = show(<Avatar avatar={ME.avatar} name="gio" />);
    fireEvent.error(container.querySelector('img')!);
    expect(container.querySelector('img')).toBeNull();
    expect(container).toHaveTextContent('G');
  });
});
