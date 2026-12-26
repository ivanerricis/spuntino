import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ACHIEVEMENT_CODES, ACHIEVEMENT_TARGETS, type AchievementsResponse } from '@shared/achievements';
import i18n, { initI18n } from '../i18n';
import { apiError, bodyOf, calls, json, mockApi, openAt } from '../test/harness';

beforeAll(() => {
  initI18n('it');
});
afterEach(async () => {
  act(() => void toast.dismiss());
  vi.unstubAllGlobals();
  window.history.pushState({}, '', '/');
  await i18n.changeLanguage('it');
});

const page = (over: Partial<AchievementsResponse> = {}): AchievementsResponse => ({
  stats: { visitedPlaces: 0, visits: 0, averageRating: null, favouriteCategoryId: null },
  badges: ACHIEVEMENT_CODES.map((code) => ({ code, target: ACHIEVEMENT_TARGETS[code], current: 0, unlockedAt: null })),
  ...over,
});
const CHECK = '/api/achievements/check';

describe('Achievements page', () => {
  it('shows every badge still to take to who has no visits yet', async () => {
    mockApi({ 'GET /api/achievements': () => json(page()) });
    openAt('/traguardi');
    const list = within(await screen.findByRole('region', { name: 'Da raggiungere' }));
    expect(list.getAllByRole('listitem')).toHaveLength(ACHIEVEMENT_CODES.length);
    expect(screen.getByText('Nessun traguardo, per ora')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'I tuoi numeri' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: /^Raggiunti/ })).not.toBeInTheDocument();
  });

  it('shows the taken ones first, latest on top, the progress and the numbers', async () => {
    const taken = { first_place: '2026-01-02T10:00:00.000Z', first_visit: '2026-03-04T10:00:00.000Z' };
    const badges = page().badges.map((b) =>
      b.code in taken
        ? { ...b, current: 1, unlockedAt: taken[b.code as keyof typeof taken] }
        : b.code === 'visited_10'
          ? { ...b, current: 3 }
          : b,
    );
    const stats = { visitedPlaces: 3, visits: 4, averageRating: 3.7, favouriteCategoryId: 'missing' };
    mockApi({ 'GET /api/achievements': () => json(page({ badges, stats })) });
    openAt('/traguardi');
    const done = within(await screen.findByRole('region', { name: 'Raggiunti (2)' }));
    expect(done.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
      'Prima spunta',
      'Primo segnaposto',
    ]);
    expect(done.getByText('Raggiunto il 4 marzo 2026')).toBeInTheDocument();
    expect(screen.getByText('3 di 10')).toBeInTheDocument();
    expect(screen.getByText('3,7 su 5')).toBeInTheDocument();
    // A category the client does not know has no name.
    expect(screen.getByText('–')).toBeInTheDocument();
  });

  it('puts the nearest to take first', async () => {
    const progress: Partial<Record<string, number>> = { visited_10: 4, cities_5: 4, visited_50: 4 };
    const badges = page().badges.map((b) => ({ ...b, current: progress[b.code] ?? 0 }));
    mockApi({ 'GET /api/achievements': () => json(page({ badges })) });
    openAt('/traguardi');
    const list = within(await screen.findByRole('region', { name: /Da raggiungere/i }));
    expect(
      list
        .getAllByRole('heading', { level: 3 })
        .slice(0, 4)
        .map((h) => h.textContent),
    ).toEqual(['In viaggio per fame', 'Buona forchetta', 'Che appetito!', 'Primo segnaposto']);
  });

  it('says so when it cannot load, and tries again', async () => {
    let ok = false;
    mockApi({ 'GET /api/achievements': () => (ok ? json(page()) : apiError(404, 'not_found')) });
    openAt('/traguardi');
    const retry = await screen.findByRole('button', { name: 'Riprova' });
    ok = true;
    await userEvent.click(retry);
    expect(await screen.findByRole('region', { name: 'Da raggiungere' })).toBeInTheDocument();
  });

  it('every badge has its texts in both languages', () => {
    for (const lng of ['it', 'en'])
      for (const code of ACHIEVEMENT_CODES)
        for (const part of ['title', 'how'])
          expect(i18n.exists(`achievements.badges.${code}.${part}`, { lng, fallbackLng: [] }), `${lng} ${code}`).toBe(
            true,
          );
  });
});

describe('Achievement messages', () => {
  const TRASH = {
    'GET /api/achievements': () => json(page()),
    'GET /api/places/trash': () =>
      json({
        items: [
          {
            id: 'p9',
            name: 'Da Nando',
            categoryId: 'x',
            deletedAt: '2026-01-01T00:00:00Z',
            purgeAt: '2026-01-31T00:00:00Z',
          },
        ],
      }),
    'POST /api/places/p9/restore': () => json({ id: 'p9' }),
  };
  const restore = async () => userEvent.click(await screen.findByRole('button', { name: 'Ripristina' }));

  it('takes note in silence when the app opens, then announces what a change unlocks', async () => {
    const fetchMock = mockApi({
      ...TRASH,
      [`POST ${CHECK}`]: (init) =>
        json({ unlocked: (bodyOf(init) as { announce: boolean }).announce ? ['first_place'] : [] }),
    });
    openAt('/cestino');
    await waitFor(() => expect(calls(fetchMock, 'POST', CHECK)).toHaveLength(1));
    await restore();
    expect(await screen.findByText('Traguardo raggiunto!', {}, { timeout: 4000 })).toBeInTheDocument();
    expect(screen.getByText('Primo segnaposto')).toBeInTheDocument();
    expect(calls(fetchMock, 'POST', CHECK).map(([, init]) => bodyOf(init))[0]).toEqual({ announce: false });
    await userEvent.click(screen.getByRole('button', { name: 'Vedi' }));
    expect(await screen.findByRole('region', { name: 'Da raggiungere' })).toBeInTheDocument();
  });

  it('several at once make one message', async () => {
    const fetchMock = mockApi({
      ...TRASH,
      [`POST ${CHECK}`]: (init) =>
        json({ unlocked: (bodyOf(init) as { announce: boolean }).announce ? ['first_place', 'first_visit'] : [] }),
    });
    openAt('/cestino');
    await waitFor(() => expect(calls(fetchMock, 'POST', CHECK)).toHaveLength(1));
    await restore();
    expect(await screen.findByText('2 traguardi raggiunti!', {}, { timeout: 4000 })).toBeInTheDocument();
  });

  it('a check that fails says nothing and does not disturb the change', async () => {
    const fetchMock = mockApi({ ...TRASH, [`POST ${CHECK}`]: () => apiError(500, 'internal') });
    openAt('/cestino');
    await waitFor(() => expect(calls(fetchMock, 'POST', CHECK)).toHaveLength(1));
    await restore();
    await waitFor(() => expect(calls(fetchMock, 'POST', '/api/places/p9/restore')).toHaveLength(1));
    await waitFor(() => expect(calls(fetchMock, 'POST', CHECK).length).toBeGreaterThan(1));
    expect(screen.queryByText('Traguardo raggiunto!')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
