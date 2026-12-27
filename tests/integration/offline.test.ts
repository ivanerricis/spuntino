import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CategoriesResponse } from '@shared/categories';
import { distinctWords, listPlaces, topPlaces } from '@shared/local-places';
import type { OfflineDetailsResponse, OfflineIndexResponse } from '@shared/offline';
import type {
  CitiesResponse,
  PlaceDto,
  PlaceListQuery,
  PlaceListResponse,
  TagsResponse,
  TopPlacesResponse,
} from '@shared/places';
import { loginAdmin, loginUser, seededMacro, seededSub, setupApi, type ApiFixture } from './helpers/api';
import { testDatabaseUrl } from './helpers/db';

describe.skipIf(!testDatabaseUrl)('copy on the device', { timeout: 30_000 }, () => {
  let fx: ApiFixture;
  let pizzeria: string;
  let gelateria: string;
  let macro: string;
  beforeAll(async () => {
    fx = await setupApi();
    pizzeria = await seededSub(fx.t, 'pizzeria');
    gelateria = await seededSub(fx.t, 'gelateria');
    macro = await seededMacro(fx.t);
  }, 60_000);
  afterAll(async () => fx?.close());

  type Agent = Awaited<ReturnType<typeof loginUser>>['agent'];
  const index = async (agent: Agent) => (await agent.get<OfflineIndexResponse>('/api/places/offline')).body;
  const details = async (agent: Agent, ids: string[]) =>
    (await agent.get<OfflineDetailsResponse>(`/api/places/offline/details?ids=${ids.join(',')}`)).body.items;
  const add = async (agent: Agent, body: object) => {
    const res = await agent.post<PlaceDto>('/api/places', { categoryId: pizzeria, status: 'to_visit', ...body });
    expect(res.status).toBe(201);
    return res.body;
  };
  const visit = (rating: number, visitedOn: string | null, review: string | null = null) => ({
    status: 'visited',
    firstVisit: { rating, visitedOn, review },
  });

  it('gives only the places of the caller, outside the trash', async () => {
    const { agent } = await loginUser(fx.t);
    const other = await loginUser(fx.t);
    const mine = await add(agent, { name: 'Mio', ...visit(4, '2026-01-02', 'Buono') });
    const gone = await add(agent, { name: 'Cestinato' });
    await agent.del(`/api/places/${gone.id}`);
    const theirs = await add(other.agent, { name: 'Altrui' });

    const res = await index(agent);
    expect(res.items.map((i) => i.id)).toEqual([mine.id]);
    expect(res.userId).not.toBe((await index(other.agent)).userId);
    const got = await details(agent, [mine.id, gone.id, theirs.id]);
    expect(got).toEqual([{ version: res.items[0]!.version, place: mine }]);
  });

  it('changes the version with the place, and with its category', async () => {
    const { agent } = await loginUser(fx.t);
    const admin = await loginAdmin(fx.t);
    const place = await add(agent, { name: 'Versioni', categoryId: gelateria });
    const version = async () => (await index(agent)).items[0]!.version;
    const first = await version();
    expect(await version()).toBe(first);
    fx.t.clock.advance(1000);
    await agent.post(`/api/places/${place.id}/visits`, { rating: 3, visitedOn: null });
    const second = await version();
    expect(second).not.toBe(first);
    const moved = await admin.agent.post(`/api/admin/categories/${gelateria}/move-places`, { targetId: pizzeria });
    expect(moved.status).toBeLessThan(300);
    expect(await version()).not.toBe(second);
  });

  it('refuses ids that are not ids, and too many of them', async () => {
    const { agent } = await loginUser(fx.t);
    expect((await agent.get('/api/places/offline/details?ids=x')).status).toBe(400);
    const many = Array.from({ length: 51 }, () => crypto.randomUUID()).join(',');
    expect((await agent.get(`/api/places/offline/details?ids=${many}`)).status).toBe(400);
  });

  it('answers without the server exactly as the server does', async () => {
    const { agent } = await loginUser(fx.t);
    const made: PlaceDto[] = [];
    const bodies: object[] = [
      { name: 'Caffè Pedrocchi', city: 'Padova', tags: ['Con amici'], coords: { lat: 45.4, lng: 11.87 } },
      { name: 'caffe Aurora', city: 'padova', notes: 'Cortile 100%', ...visit(4.5, '2026-03-01', 'Ottimo tè') },
      { name: 'Zucca', city: 'Bologna', categoryId: gelateria, ...visit(4.5, '2026-03-01') },
      { name: 'Aurora', categoryId: gelateria, tags: ['con AMICI', 'All’aperto'], ...visit(2, null) },
      { name: 'Aurora', city: 'Roma', coords: { lat: 41.9, lng: 12.5 }, ...visit(5, '2025-12-31') },
      { name: 'Molo', city: 'Bari', coords: { lat: 41.1, lng: 16.8 } },
    ];
    for (const body of bodies) {
      made.push(await add(agent, body));
      fx.t.clock.advance(1000);
    }
    for (const [i, days] of [
      [1, ['2026-04-01', null]],
      [2, ['2026-02-01', '2026-04-01']],
      [4, ['2026-01-01']],
    ] as const) {
      for (const visitedOn of days) {
        await agent.post(`/api/places/${made[i]!.id}/visits`, { rating: 3.5, visitedOn });
        fx.t.clock.advance(1000);
      }
    }
    const copy = (
      await details(
        agent,
        (await index(agent)).items.map((i) => i.id),
      )
    ).map((d) => d.place);
    const { categories } = (await agent.get<CategoriesResponse>('/api/categories')).body;

    const filters: PlaceListQuery[] = [
      {},
      { status: 'visited' },
      { status: 'to_visit' },
      { q: 'CAFFE' },
      { q: 'ottimo te' },
      { q: '100%' },
      { q: 'amici' },
      { q: 'niente' },
      { city: 'PADOVA' },
      { tags: 'con amici' as never },
      { tags: 'con amici,all’aperto' as never },
      { minRating: 4 },
      { categoryId: macro },
      { categoryId: gelateria, minRating: 3 },
      { offset: 2, limit: 3 },
    ];
    const orders: PlaceListQuery[] = [
      {},
      { sort: 'recent' },
      { sort: 'name' },
      { sort: 'rating' },
      { sort: 'visited' },
      { sort: 'visits' },
      { sort: 'distance', lat: 41.9, lng: 12.5 },
    ];
    for (const filter of filters) {
      for (const order of orders) {
        const query = { ...filter, ...order };
        const params = new URLSearchParams(Object.entries(query).map(([k, v]) => [k, String(v)]));
        const server = await agent.get<PlaceListResponse>(`/api/places?${params}`);
        expect(server.status, params.toString()).toBe(200);
        expect(listPlaces(copy, categories, query), params.toString()).toEqual(server.body);
      }
    }
    expect(topPlaces(copy)).toEqual((await agent.get<TopPlacesResponse>('/api/places/top')).body.items);
    expect(distinctWords(copy.map((p) => p.city)).map((c) => c.toLowerCase())).toEqual(
      (await agent.get<CitiesResponse>('/api/places/cities')).body.cities.map((c) => c.toLowerCase()),
    );
    expect(distinctWords(copy.flatMap((p) => p.tags))).toEqual(
      (await agent.get<TagsResponse>('/api/places/tags')).body.tags,
    );
  });
});
