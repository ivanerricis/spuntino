import { render } from '@testing-library/react';
import type { Me } from '@shared/auth';
import type { CategoryDto } from '@shared/categories';
import type { PlaceDto, PlaceSummary } from '@shared/places';
import type { ProfileDto } from '@shared/profile';
import type { VisitDto } from '@shared/visits';
import { vi } from 'vitest';
import { App } from '../app';

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
export const noContent = () => new Response(null, { status: 204 });
export const apiError = (status: number, code: string, fields?: Record<string, string>) =>
  json({ error: { code, message: 'x', requestId: 'r', ...(fields ? { fields } : {}) } }, status);

export const ME: Me = {
  id: 'u1',
  username: 'mario',
  role: 'user',
  twoFactorEnabled: true,
  show2faReminder: false,
  elevatedUntil: null,
  locale: 'it',
  step: 'done',
  displayName: null,
  avatar: { kind: 'initials', illustration: null, photoUrl: null },
  email: 'mario@example.com',
  emailVerified: true,
  pendingEmail: null,
  emailEnabled: true,
};
export const ADMIN: Me = { ...ME, id: 'a1', username: 'anna', role: 'admin' };

const cat = (c: Partial<CategoryDto> & Pick<CategoryDto, 'id'>): CategoryDto => ({
  parentId: null,
  kind: 'common',
  nameKey: null,
  name: null,
  nameEn: null,
  icon: 'ForkKnife',
  sortOrder: 0,
  archived: false,
  placeCount: 0,
  ...c,
});
export const CATEGORIES: CategoryDto[] = [
  cat({ id: '0193a000-0000-7000-8000-000000000001', nameKey: 'categories.cibo' }),
  cat({
    id: '0193a000-0000-7000-8000-000000000002',
    parentId: '0193a000-0000-7000-8000-000000000001',
    nameKey: 'categories.pizzeria',
    icon: 'Pizza',
    sortOrder: 1,
    placeCount: 1,
  }),
  cat({
    id: '0193a000-0000-7000-8000-000000000003',
    parentId: '0193a000-0000-7000-8000-000000000001',
    nameKey: 'categories.gelateria',
    icon: 'IceCream',
    sortOrder: 2,
  }),
  cat({
    id: '0193a000-0000-7000-8000-000000000004',
    parentId: '0193a000-0000-7000-8000-000000000001',
    kind: 'personal',
    name: 'Sushi bar',
    icon: 'Fish',
    sortOrder: 0,
  }),
];

const NOW = '2026-12-10T10:00:00.000Z';
export const PLACE: PlaceDto = {
  id: 'p1',
  name: 'Da Michele',
  categoryId: '0193a000-0000-7000-8000-000000000002',
  status: 'to_visit',
  rating: null,
  visitCount: 0,
  lastVisitedOn: null,
  notes: null,
  address: 'Via Cesare Sersale 1',
  city: 'Napoli',
  mapUrl: null,
  phone: null,
  website: null,
  coords: null,
  tags: [],
  photos: [],
  visits: [],
  spending: [],
  createdAt: NOW,
  updatedAt: NOW,
  deletedAt: null,
};

/** A saved visit, for places that were visited. */
export const VISIT: VisitDto = {
  id: 'v1',
  placeId: 'p1',
  visitedOn: '2026-12-01',
  rating: 4,
  review: null,
  spent: null,
  currency: null,
  photos: [],
  receipt: null,
  createdAt: NOW,
  updatedAt: NOW,
};
/** The place as the server sends it once it has these visits (newest first). */
export function visitedPlace(visits: VisitDto[], base: PlaceDto = PLACE): PlaceDto {
  const rating = visits.length ? Math.round((visits.reduce((n, v) => n + v.rating, 0) / visits.length) * 2) / 2 : null;
  return {
    ...base,
    status: visits.length ? 'visited' : 'to_visit',
    rating,
    visitCount: visits.length,
    lastVisitedOn: visits[0]?.visitedOn ?? null,
    visits,
  };
}
export const summary = (p: PlaceDto): PlaceSummary => ({
  id: p.id,
  name: p.name,
  categoryId: p.categoryId,
  status: p.status,
  rating: p.rating,
  visitCount: p.visitCount,
  city: p.city,
  lastVisitedOn: p.lastVisitedOn,
  cover: p.photos[0] ?? null,
  hasCoords: p.coords !== null,
  tags: p.tags,
  createdAt: p.createdAt,
  updatedAt: p.updatedAt,
});
export const PROFILE: ProfileDto = {
  username: 'mario',
  role: 'user',
  displayName: null,
  firstName: null,
  lastName: null,
  homeCity: 'Napoli',
  avatar: { kind: 'initials', illustration: null, photoUrl: null },
  ratingImage: null,
  createdAt: NOW,
  stats: { places: 3, toVisit: 2, visited: 1, personalCategories: 1 },
  storage: { usedBytes: 0, limitBytes: null },
};

export type Handler = (init: RequestInit | undefined, url: URL) => Response | Promise<Response>;
/**
 * Fake API keyed by "METHOD /path" (query string ignored, available as url.searchParams).
 * Unknown calls answer 404 not_found. Defaults cover what every page loads.
 */
export function mockApi(routes: Record<string, Handler>, me: Me = ME) {
  const all: Record<string, Handler> = {
    'GET /api/auth/me': () => json(me),
    'GET /api/categories': () => json({ categories: CATEGORIES }),
    'GET /api/profile': () => json(PROFILE),
    'GET /api/map/config': () =>
      json({
        tileUrl: 'https://tile.example/{z}/{x}/{y}.png',
        attribution: 'OSM',
        geocodingEnabled: true,
        suggestEnabled: false,
      }),
    'POST /api/achievements/check': () => json({ unlocked: [] }),
    'GET /api/places/cities': () => json({ cities: ['Napoli'] }),
    'GET /api/places/tags': () => json({ tags: [] }),
    'GET /api/places/top': () => json({ items: [] }),
    'GET /api/places/similar': () => json({ items: [] }),
    'GET /api/lists': () => json({ lists: [], invites: [] }),
    ...routes,
  };
  const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(input, 'http://localhost');
    const handler = all[`${init?.method ?? 'GET'} ${url.pathname}`];
    return handler ? handler(init, url) : apiError(404, 'not_found');
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

export function calls(fetchMock: ReturnType<typeof mockApi>, method: string, path: string) {
  return fetchMock.mock.calls.filter(
    ([u, init]) => (init?.method ?? 'GET') === method && new URL(u, 'http://localhost').pathname === path,
  );
}
export const bodyOf = (init: RequestInit | undefined) => JSON.parse(String(init?.body)) as unknown;

export function openAt(path: string): void {
  window.history.pushState({}, '', path);
  render(<App />);
}
