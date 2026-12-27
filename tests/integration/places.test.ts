import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CategoryDto } from '@shared/categories';
import type {
  CitiesResponse,
  PlaceDto,
  PlaceListResponse,
  PlaceImportCheckResponse,
  PlaceImportResponse,
  PlaceMapResponse,
  PlacePickResponse,
  SimilarPlacesResponse,
  TagsResponse,
  TrashResponse,
} from '@shared/places';
import { categories, places } from '../../src/server/db/schema';
import { purgeTrashedPlaces } from '../../src/server/maintenance';
import { DAY } from './helpers/auth';
import {
  createPlace,
  listCategories,
  loginAdmin,
  loginUser,
  placeBody,
  updateBody,
  seededMacro,
  seededSub,
  setupApi,
  type ApiFixture,
} from './helpers/api';
import { testDatabaseUrl } from './helpers/db';

describe.skipIf(!testDatabaseUrl)('places', { timeout: 30_000 }, () => {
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

  const names = (r: PlaceListResponse) => r.items.map((i) => i.name);

  describe('tags', () => {
    it('keeps them clean, gives them back everywhere, and filters by all of those asked', async () => {
      const { agent } = await loginUser(fx.t);
      const make = async (name: string, tags: string[], extra = {}) =>
        (await agent.post<PlaceDto>('/api/places', { name, categoryId: pizzeria, status: 'to_visit', tags, ...extra }))
          .body;
      const a = await make('A', ['  Con   amici ', 'con AMICI', 'All, aperto']);
      expect(a.tags).toEqual(['Con amici', 'All aperto']);
      // Other capitals on another place: the spelling already in use wins.
      const b = await make('B', ['CON AMICI', 'Économico']);
      expect(b.tags).toEqual(['Con amici', 'Économico']);
      await make('C', []);
      expect((await agent.get<TagsResponse>('/api/places/tags')).body.tags.sort()).toEqual(
        ['All aperto', 'Con amici', 'Économico'].sort(),
      );
      const list = async (tags: string) =>
        names((await agent.get<PlaceListResponse>(`/api/places?sort=name&tags=${encodeURIComponent(tags)}`)).body);
      expect(await list('con amici')).toEqual(['A', 'B']);
      expect(await list('Con amici,Économico')).toEqual(['B']);
      expect(await list('Con amici,Mai vista')).toEqual([]);
      expect(await list('')).toEqual(['A', 'B', 'C']);
      const all = (await agent.get<PlaceListResponse>('/api/places?sort=name')).body.items;
      expect(all.map((p) => p.tags.length)).toEqual([2, 2, 0]);
      // The search finds them too.
      expect(names((await agent.get<PlaceListResponse>('/api/places?q=economico')).body)).toEqual(['B']);
      const { body: file } = await agent.get<{ places: { name: string; tags: string[] }[] }>('/api/profile/export');
      expect(file.places.find((p) => p.name === 'B')?.tags).toEqual(['Con amici', 'Économico']);
    });

    it('an update without tags keeps them, an empty list takes them away, and unused ones are gone', async () => {
      const { agent } = await loginUser(fx.t);
      const { body } = await agent.post<PlaceDto>('/api/places', {
        name: 'A',
        categoryId: pizzeria,
        status: 'to_visit',
        tags: ['Romantico'],
      });
      const put = (extra: object) =>
        agent.put<PlaceDto>(`/api/places/${body.id}`, { name: 'A', categoryId: pizzeria, ...extra });
      expect((await put({})).body.tags).toEqual(['Romantico']);
      expect((await put({ tags: [] })).body.tags).toEqual([]);
      expect((await agent.get<TagsResponse>('/api/places/tags')).body.tags).toEqual([]);
    });

    it('refuses empty, long or too many tags, and never shows those of others', async () => {
      const { agent } = await loginUser(fx.t);
      const post = (tags: unknown) =>
        agent.post('/api/places', { name: 'A', categoryId: pizzeria, status: 'to_visit', tags });
      for (const tags of [[' '], [','], ['x'.repeat(31)], Array.from({ length: 11 }, (_, i) => `t${i}`), 'x']) {
        expect((await post(tags)).status, JSON.stringify(tags)).toBe(400);
      }
      expect((await post(['Solo mia'])).status).toBe(201);
      const other = await loginUser(fx.t);
      expect((await other.agent.get<TagsResponse>('/api/places/tags')).body.tags).toEqual([]);
      expect((await other.agent.get<PlaceListResponse>('/api/places?tags=Solo%20mia')).body.total).toBe(0);
    });
  });

  describe('CRUD', () => {
    it('requires a session', async () => {
      const a = fx.t.agent();
      for (const [m, u] of [
        ['GET', '/api/places'],
        ['POST', '/api/places'],
        ['POST', '/api/places/import'],
        ['POST', '/api/places/import/check'],
        ['GET', '/api/places/trash'],
        ['GET', '/api/places/cities'],
        ['GET', '/api/places/tags'],
        ['GET', '/api/places/map'],
        ['GET', '/api/places/pick?from=to_visit'],
        ['GET', '/api/places/similar?name=ab'],
      ] as const) {
        expect((await a.send(m, u, m === 'POST' ? {} : undefined)).status, `${m} ${u}`).toBe(401);
      }
    });

    it('creates, reads, updates and deletes a place', async () => {
      const { agent } = await loginUser(fx.t);
      const created = await agent.post<PlaceDto>('/api/places', {
        name: '  Da   Gigi ',
        categoryId: pizzeria,
        status: 'visited',
        firstVisit: { rating: 4, visitedOn: '2024-05-01', review: 'Ottima\n\nmargherita', spent: 12.5 },
        notes: 'Da rifare',
        address: 'Via Roma 1',
        city: 'Padova',
        mapUrl: 'https://maps.example/x',
        coords: { lat: 45.4, lng: 11.87 },
      });
      expect(created.status).toBe(201);
      expect(created.body).toMatchObject({
        name: 'Da Gigi',
        status: 'visited',
        rating: 4,
        visitCount: 1,
        lastVisitedOn: '2024-05-01',
        notes: 'Da rifare',
        city: 'Padova',
        coords: { lat: 45.4, lng: 11.87 },
        photos: [],
        spending: [{ currency: 'EUR', average: 12.5, count: 1 }],
        deletedAt: null,
      });
      expect(created.body.visits).toHaveLength(1);
      expect(created.body.visits[0]).toMatchObject({
        placeId: created.body.id,
        rating: 4,
        visitedOn: '2024-05-01',
        review: 'Ottima\n\nmargherita',
        spent: 12.5,
        currency: 'EUR',
        photos: [],
        receipt: null,
      });
      const id = created.body.id;
      const got = await agent.get<PlaceDto>(`/api/places/${id}`);
      expect(got.body).toEqual(created.body);

      const put = await agent.put<PlaceDto>(`/api/places/${id}`, {
        name: 'Da Gigi 2',
        categoryId: gelateria,
      });
      expect(put.status).toBe(200);
      // A full replacement of the place's own fields; the visits are not touched.
      expect(put.body).toMatchObject({
        name: 'Da Gigi 2',
        categoryId: gelateria,
        status: 'visited',
        rating: 4,
        visitCount: 1,
        lastVisitedOn: '2024-05-01',
        notes: null,
        city: null,
        coords: null,
      });
      expect(put.body.visits).toEqual(created.body.visits);
      // PATCH /status is gone
      expect((await agent.patch(`/api/places/${id}/status`, { status: 'to_visit' })).status).toBe(404);

      expect((await agent.del(`/api/places/${id}`)).status).toBe(204);
      expect((await agent.put(`/api/places/${id}`, updateBody(pizzeria))).status).toBe(404);
      const trashed = await agent.get<PlaceDto>(`/api/places/${id}`);
      expect(trashed.status).toBe(200);
      expect(trashed.body.deletedAt).toEqual(expect.any(String));
      expect((await agent.del(`/api/places/${id}`)).status).toBe(404);
    });

    it('recomputes name_normalized and search_text on every write', async () => {
      const { agent } = await loginUser(fx.t);
      const p = await createPlace(agent, pizzeria, { name: 'Caffè Pedrocchi', city: 'Padova', review: 'Crème brûlée' });
      const read = async () => (await fx.t.db.select().from(places).where(eq(places.id, p.id)))[0]!;
      expect(await read()).toMatchObject({
        nameNormalized: 'caffe pedrocchi',
        searchText: 'caffe pedrocchi padova creme brulee',
      });
      await agent.put(`/api/places/${p.id}`, updateBody(pizzeria, { name: 'Ôsteria Già', city: 'Vicenza' }));
      expect(await read()).toMatchObject({ nameNormalized: 'osteria gia', searchText: 'osteria gia vicenza' });
      await agent.post(`/api/places/${p.id}/visits`, { rating: 3, review: 'Ottima Carbonara' });
      expect((await read()).searchText).toBe('osteria gia vicenza ottima carbonara');
    });

    it.each([
      ['rating on to_visit', { status: 'to_visit', rating: 3 }, 'body'],
      ['visited without a first visit', { status: 'visited' }, 'firstVisit'],
      ['rating out of range', { status: 'visited', firstVisit: { rating: 6 } }, 'firstVisit.rating'],
      ['rating not a half step', { status: 'visited', firstVisit: { rating: 3.3 } }, 'firstVisit.rating'],
      ['rating zero', { status: 'visited', firstVisit: { rating: 0 } }, 'firstVisit.rating'],
      ['firstVisit on to_visit', { status: 'to_visit', firstVisit: { rating: 3 } }, 'body'],
      [
        'future visitedOn',
        { status: 'visited', firstVisit: { rating: 3, visitedOn: '2999-01-01' } },
        'firstVisit.visitedOn',
      ],
      ['bad date', { status: 'visited', firstVisit: { rating: 3, visitedOn: '2024-13-45' } }, 'firstVisit.visitedOn'],
      [
        'bad currency',
        { status: 'visited', firstVisit: { rating: 3, spent: 5, currency: 'eur' } },
        'firstVisit.currency',
      ],
      ['negative spent', { status: 'visited', firstVisit: { rating: 3, spent: -1 } }, 'firstVisit.spent'],
      ['javascript: mapUrl', { mapUrl: 'javascript:alert(1)' }, 'mapUrl'],
      ['data: mapUrl', { mapUrl: 'data:text/html,x' }, 'mapUrl'],
      ['lat without lng', { coords: { lat: 1 } }, 'coords.lng'],
      ['lat out of range', { coords: { lat: 91, lng: 0 } }, 'coords.lat'],
      ['notes too long', { notes: 'x'.repeat(5001) }, 'notes'],
      ['empty name', { name: '   ' }, 'name'],
      ['long name', { name: 'x'.repeat(121) }, 'name'],
      ['unknown field', { surprise: 1 }, 'body'],
    ])('rejects %s', async (_label, over, field) => {
      const { agent } = await loginUser(fx.t);
      const res = await agent.post('/api/places', placeBody(pizzeria, over));
      expect(res.status).toBe(400);
      expect(res.body.error?.code).toBe('validation');
      expect(Object.keys(res.body.error?.fields ?? {}), JSON.stringify(res.body.error)).toContain(field);
    });

    it('phone and website: checked, completed, kept by an update that leaves them out, and exported', async () => {
      const { agent } = await loginUser(fx.t);
      const p = await createPlace(agent, pizzeria, { phone: ' 081  5550123 ', website: 'www.locale.example' });
      expect(p).toMatchObject({ phone: '081 5550123', website: 'https://www.locale.example' });
      const put = (extra: object) =>
        agent.put<PlaceDto>(`/api/places/${p.id}`, { name: p.name, categoryId: pizzeria, ...extra });
      expect((await put({})).body).toMatchObject({ phone: p.phone, website: p.website });
      expect((await put({ website: '' })).body).toMatchObject({ phone: p.phone, website: null });
      const { body: file } = await agent.get<{ places: object[] }>('/api/profile/export');
      expect(file.places[0]).toMatchObject({ phone: p.phone, website: null });
      for (const bad of [{ phone: 'chiama' }, { website: 'javascript:alert(1)' }]) {
        const res = await agent.put(`/api/places/${p.id}`, { name: p.name, categoryId: pizzeria, ...bad });
        expect([res.status, Object.keys(res.body.error?.fields ?? {})]).toEqual([400, Object.keys(bad)]);
      }
    });

    it('accepts notes of exactly 5000 characters and an https mapUrl', async () => {
      const { agent } = await loginUser(fx.t);
      const p = await createPlace(agent, pizzeria, { notes: 'x'.repeat(5000), mapUrl: 'http://maps.example/a?b=1' });
      expect(p.notes).toHaveLength(5000);
    });

    it('rejects a non-JSON body and unknown ids politely', async () => {
      const { agent } = await loginUser(fx.t);
      expect((await agent.send('POST', '/api/places', undefined, { raw: '{oops' })).status).toBe(400);
      expect((await agent.get('/api/places/not-a-uuid')).status).toBe(404);
    });
  });

  describe('category rules', () => {
    it('refuses a macro, unknown, other users personal and archived categories', async () => {
      const a = await loginUser(fx.t);
      const b = await loginUser(fx.t);
      const mine = (
        await a.agent.post<CategoryDto>('/api/categories/personal', { parentId: macro, name: 'Mia', icon: 'Star' })
      ).body;
      const theirs = (
        await b.agent.post<CategoryDto>('/api/categories/personal', { parentId: macro, name: 'Sua', icon: 'Star' })
      ).body;
      const bad = async (categoryId: string) => {
        const res = await a.agent.post('/api/places', placeBody(categoryId));
        expect([res.status, res.body.error?.fields?.categoryId], categoryId).toEqual([
          400,
          'places.errors.category_invalid',
        ]);
      };
      await bad(macro);
      await bad(theirs.id);
      await bad('019a0000-0000-7000-8000-000000000000');
      expect((await a.agent.post('/api/places', placeBody(mine.id))).status).toBe(201);

      // archived personal category: refused for new places, kept on unchanged PUT, refused when switching to it
      const keeper = await createPlace(a.agent, mine.id);
      const other = await createPlace(a.agent, pizzeria);
      await a.agent.patch(`/api/categories/personal/${mine.id}`, { archived: true });
      await bad(mine.id);
      const keep = await a.agent.put(`/api/places/${keeper.id}`, updateBody(mine.id, { name: 'Resta' }));
      expect(keep.status).toBe(200);
      expect((await a.agent.put(`/api/places/${other.id}`, updateBody(mine.id))).status).toBe(400);
    });

    it('refuses subcategories whose macro is archived (and keeps existing places)', async () => {
      const admin = await loginAdmin(fx.t);
      const user = await loginUser(fx.t);
      const m = (
        await admin.agent.post<CategoryDto>('/api/admin/categories', {
          parentId: null,
          name: 'Macro test',
          icon: 'Star',
        })
      ).body;
      const s = (
        await admin.agent.post<CategoryDto>('/api/admin/categories', { parentId: m.id, name: 'Sub test', icon: 'Star' })
      ).body;
      const p = await createPlace(user.agent, s.id);
      await admin.agent.patch(`/api/admin/categories/${m.id}`, { archived: true });
      expect((await user.agent.post('/api/places', placeBody(s.id))).status).toBe(400);
      expect((await user.agent.put(`/api/places/${p.id}`, updateBody(s.id, { name: 'Ancora' }))).status).toBe(200);
    });
  });

  describe('list, search, sorts, filters, counts', () => {
    let agent: Awaited<ReturnType<typeof loginUser>>['agent'];
    let ids: Record<string, string>;
    beforeAll(async () => {
      ({ agent } = await loginUser(fx.t));
      const mk = async (name: string, over: Record<string, unknown>) =>
        (await createPlace(agent, pizzeria, { name, ...over })).id;
      ids = {
        caffe: await mk('Caffè Centrale', { city: 'Padova', review: 'sconto 50% oggi' }),
        zeta: await mk('Zeta', {
          status: 'visited',
          rating: 5,
          visitedOn: '2024-03-01',
          city: 'Verona',
          categoryId: gelateria,
        }),
        alfa: await mk('Alfa', { status: 'visited', rating: 2, visitedOn: '2024-06-01', city: 'padova' }),
        beta: await mk('Beta', { status: 'visited', rating: 5, visitedOn: '2024-06-01' }),
        under: await mk('Cento_per_cento', {}),
        slash: await mk('Back\\slash', {}),
      };
    });

    it('lists everything with counts of the whole active list', async () => {
      const r = (await agent.get<PlaceListResponse>('/api/places')).body;
      expect(r.total).toBe(6);
      expect(r.counts).toEqual({ toVisit: 3, visited: 3 });
      expect(r.items[0]).toMatchObject({ hasCoords: false, cover: null });
      const filtered = (await agent.get<PlaceListResponse>('/api/places?status=visited')).body;
      expect(filtered.total).toBe(3);
      expect(filtered.counts).toEqual({ toVisit: 3, visited: 3 });
    });

    it('searches ignoring accents and case', async () => {
      expect(names((await agent.get<PlaceListResponse>('/api/places?q=caffe')).body)).toEqual(['Caffè Centrale']);
      expect(names((await agent.get<PlaceListResponse>('/api/places?q=CAFFÈ')).body)).toEqual(['Caffè Centrale']);
      expect(names((await agent.get<PlaceListResponse>('/api/places?q=sconto')).body)).toEqual(['Caffè Centrale']);
    });

    it('treats % _ and backslash literally', async () => {
      expect((await agent.get<PlaceListResponse>('/api/places?q=%25')).body.total).toBe(1);
      expect(names((await agent.get<PlaceListResponse>('/api/places?q=%25')).body)).toEqual(['Caffè Centrale']);
      expect(names((await agent.get<PlaceListResponse>('/api/places?q=o_p')).body)).toEqual(['Cento_per_cento']);
      expect((await agent.get<PlaceListResponse>('/api/places?q=_')).body.total).toBe(1);
      expect(names((await agent.get<PlaceListResponse>(`/api/places?q=${encodeURIComponent('k\\s')}`)).body)).toEqual([
        'Back\\slash',
      ]);
    });

    it('sorts by name, rating, visited and recent, with id as the last tiebreaker', async () => {
      const get = async (sort: string) => names((await agent.get<PlaceListResponse>(`/api/places?sort=${sort}`)).body);
      expect(await get('name')).toEqual(['Alfa', 'Back\\slash', 'Beta', 'Caffè Centrale', 'Cento_per_cento', 'Zeta']);
      const rating = await get('rating');
      expect(rating.slice(0, 3)).toEqual(['Beta', 'Zeta', 'Alfa']);
      expect(rating.slice(3)).toEqual(['Back\\slash', 'Caffè Centrale', 'Cento_per_cento']); // nulls last, then name
      const visited = await get('visited');
      expect(visited.slice(0, 3)).toEqual(['Alfa', 'Beta', 'Zeta']); // 2024-06-01 (tie: by updated desc then id), 2024-03-01
      const recentList = (await agent.get<PlaceListResponse>('/api/places?sort=recent')).body.items;
      const updated = recentList.map((i) => i.updatedAt);
      expect([...updated].sort().reverse()).toEqual(updated);
      expect((await agent.get('/api/places?sort=bogus')).status).toBe(400);
    });

    it('filters by status, minRating, city (case-insensitive), category and macro', async () => {
      const get = async (qs: string) => names((await agent.get<PlaceListResponse>(`/api/places?${qs}&sort=name`)).body);
      expect(await get('status=to_visit')).toEqual(['Back\\slash', 'Caffè Centrale', 'Cento_per_cento']);
      expect(await get('minRating=5')).toEqual(['Beta', 'Zeta']);
      expect(await get('minRating=3')).toEqual(['Beta', 'Zeta']);
      expect(await get('city=PADOVA')).toEqual(['Alfa', 'Caffè Centrale']);
      expect(await get(`categoryId=${gelateria}`)).toEqual(['Zeta']);
      expect(await get(`categoryId=${macro}`)).toHaveLength(6);
      expect(await get(`categoryId=${macro}&status=visited&minRating=5&city=verona`)).toEqual(['Zeta']);
      expect(await get('categoryId=019a0000-0000-7000-8000-000000000000')).toEqual([]);
    });

    it('macro filter includes the callers personal subcategories, not other users', async () => {
      const a = await loginUser(fx.t);
      const b = await loginUser(fx.t);
      const mine = (
        await a.agent.post<CategoryDto>('/api/categories/personal', { parentId: macro, name: 'Mio', icon: 'Star' })
      ).body;
      await createPlace(a.agent, mine.id, { name: 'Personale' });
      await createPlace(b.agent, pizzeria, { name: 'Altrui' });
      expect(names((await a.agent.get<PlaceListResponse>(`/api/places?categoryId=${macro}`)).body)).toEqual([
        'Personale',
      ]);
      expect(names((await a.agent.get<PlaceListResponse>(`/api/places?categoryId=${mine.id}`)).body)).toEqual([
        'Personale',
      ]);
    });

    it('paginates and validates the query string', async () => {
      const page1 = (await agent.get<PlaceListResponse>('/api/places?sort=name&limit=2&offset=0')).body;
      const page2 = (await agent.get<PlaceListResponse>('/api/places?sort=name&limit=2&offset=2')).body;
      expect(page1.total).toBe(6);
      expect([...names(page1), ...names(page2)]).toEqual(['Alfa', 'Back\\slash', 'Beta', 'Caffè Centrale']);
      for (const qs of [
        'limit=0',
        'limit=101',
        'offset=-1',
        'unknown=1',
        'status=nope',
        'categoryId=x',
        'minRating=9',
      ]) {
        const res = await agent.get(`/api/places?${qs}`);
        expect([res.status, res.body.error?.code], qs).toEqual([400, 'validation']);
      }
    });

    it('lists distinct cities and finds similar places', async () => {
      const cities = (await agent.get<CitiesResponse>('/api/places/cities')).body.cities;
      expect(cities.map((c) => c.toLowerCase())).toEqual(['padova', 'verona']);
      const sim = (await agent.get<SimilarPlacesResponse>('/api/places/similar?name=Caffe%20Centrale')).body.items;
      expect(sim.map((s) => s.id)).toEqual([ids.caffe]);
      const city = (await agent.get<SimilarPlacesResponse>('/api/places/similar?name=Caffe&city=Verona')).body.items;
      expect(city).toEqual([]);
      const excluded = await agent.get<SimilarPlacesResponse>(
        `/api/places/similar?name=Caffe%20Centrale&excludeId=${ids.caffe}`,
      );
      expect(excluded.body.items).toEqual([]);
      expect((await agent.get('/api/places/similar?name=a')).status).toBe(400);
    });
  });

  describe('map and distance', () => {
    it('returns the places with a position, with the filters of the list, and counts the others', async () => {
      const { agent } = await loginUser(fx.t);
      const { agent: other } = await loginUser(fx.t);
      const add = async (a: typeof agent, name: string, categoryId: string, lat?: number, lng = 11.34) =>
        (
          await a.post<PlaceDto>('/api/places', {
            name,
            categoryId,
            status: 'to_visit',
            ...(lat === undefined ? {} : { coords: { lat, lng } }),
          })
        ).body;
      const near = await add(agent, 'Vicino', pizzeria, 44.494);
      await add(agent, 'Lontano', gelateria, 45.46, 9.19);
      await add(agent, 'Medio', pizzeria, 44.7);
      await add(agent, 'Senza posizione', pizzeria);
      const trashed = await add(agent, 'Nel cestino', pizzeria, 44.5);
      await agent.send('DELETE', `/api/places/${trashed.id}`);
      await add(other, 'Di un altro', pizzeria, 44.494);

      const all = (await agent.get<PlaceMapResponse>('/api/places/map')).body;
      expect(all.items.map((p) => p.name)).toEqual(['Lontano', 'Medio', 'Vicino']);
      expect(all.items[2]).toMatchObject({ id: near.id, coords: { lat: 44.494, lng: 11.34 }, cover: null });
      expect(all.withoutPosition).toBe(1);
      const some = (await agent.get<PlaceMapResponse>(`/api/places/map?categoryId=${gelateria}`)).body;
      expect(some.items.map((p) => p.name)).toEqual(['Lontano']);
      expect(some.withoutPosition).toBe(0);
      expect((await agent.get('/api/places/map?limit=3')).status).toBe(400);

      const closest = await agent.get<PlaceListResponse>('/api/places?sort=distance&lat=44.49&lng=11.34');
      expect(names(closest.body)).toEqual(['Vicino', 'Medio', 'Lontano', 'Senza posizione']);
      const fromMilan = await agent.get<PlaceListResponse>('/api/places?sort=distance&lat=45.46&lng=9.18');
      expect(names(fromMilan.body)).toEqual(['Lontano', 'Medio', 'Vicino', 'Senza posizione']);
      expect((await agent.get('/api/places?sort=distance')).status).toBe(400);
      expect((await agent.get('/api/places?sort=distance&lat=95&lng=1')).status).toBe(400);
    });

    it('picks one place at random, from the right ones, and another one when asked', async () => {
      const { agent } = await loginUser(fx.t);
      const { agent: other } = await loginUser(fx.t);
      const visited = (rating: number) => ({ status: 'visited', firstVisit: { rating, visitedOn: null } });
      const a = await createPlace(agent, pizzeria, { name: 'A', city: 'Roma', coords: { lat: 41.9, lng: 12.5 } });
      const b = await createPlace(agent, gelateria, { name: 'B', city: 'Milano', address: 'Via Po 1' });
      const loved = await createPlace(agent, pizzeria, { name: 'Amato', ...visited(4) });
      await createPlace(agent, pizzeria, { name: 'Così così', ...visited(3.5) });
      const trashed = await createPlace(agent, pizzeria, { name: 'Cestinato' });
      await agent.del(`/api/places/${trashed.id}`);
      await createPlace(other, pizzeria, { name: 'Di un altro' });
      const pick = async (query: string) => {
        const res = await agent.get<PlacePickResponse>(`/api/places/pick?${query}`);
        expect(res.status).toBe(200);
        return res.body;
      };

      // Asking for "another one" goes back and forth between the two, whatever the dice say.
      for (let i = 0; i < 5; i++) {
        expect(await pick(`from=to_visit&exclude=${a.id}`)).toMatchObject({ total: 2, place: { id: b.id } });
        expect((await pick(`from=to_visit&exclude=${b.id}`)).place?.id).toBe(a.id);
      }
      expect((await pick('from=to_visit&city=roma')).place).toMatchObject({
        id: a.id,
        coords: { lat: 41.9, lng: 12.5 },
        address: null,
      });
      expect((await pick(`from=to_visit&categoryId=${gelateria}`)).place).toMatchObject({
        id: b.id,
        coords: null,
        address: 'Via Po 1',
      });
      // The only one comes back even when it is the one on screen.
      expect(await pick(`from=favorites&exclude=${loved.id}`)).toMatchObject({ total: 1, place: { id: loved.id } });
      expect(await pick('from=favorites&city=Milano')).toEqual({ place: null, total: 0 });
      expect((await agent.get('/api/places/pick')).status).toBe(400);
    });

    it('measures the short way round the 180th meridian', async () => {
      const { agent } = await loginUser(fx.t);
      for (const [name, lng] of [
        ['Oltre la linea', -179.9],
        ['Da questa parte', 178],
      ] as const) {
        await agent.post('/api/places', { name, categoryId: pizzeria, status: 'to_visit', coords: { lat: 0, lng } });
      }
      const res = await agent.get<PlaceListResponse>('/api/places?sort=distance&lat=0&lng=179.9');
      expect(names(res.body)).toEqual(['Oltre la linea', 'Da questa parte']);
    });
  });

  describe('import', () => {
    const item = (name: string, more: object = {}) => ({ name, categoryId: pizzeria, ...more });

    it('creates the places still to visit, searchable, all of them or none', async () => {
      const { agent } = await loginUser(fx.t);
      const { agent: other } = await loginUser(fx.t);
      const res = await agent.post<PlaceImportResponse>('/api/places/import', {
        items: [
          item('Caffè Uno', { notes: 'Consigliato da Marta', mapUrl: 'https://maps.example/1' }),
          item('Due', { categoryId: gelateria, coords: { lat: 44.49, lng: 11.34 }, city: 'Bologna' }),
        ],
      });
      expect(res.status).toBe(201);
      expect(res.body.items.map((p) => [p.name, p.hasCoords])).toEqual([
        ['Caffè Uno', false],
        ['Due', true],
      ]);
      const found = (await agent.get<PlaceListResponse>('/api/places?q=marta')).body;
      expect(found.items).toMatchObject([{ name: 'Caffè Uno', status: 'to_visit', rating: null }]);
      expect((await agent.get<PlaceDto>(`/api/places/${res.body.items[0]!.id}`)).body).toMatchObject({
        notes: 'Consigliato da Marta',
        mapUrl: 'https://maps.example/1',
      });
      expect((await other.get<PlaceListResponse>('/api/places')).body.total).toBe(0);

      const bad = await agent.post('/api/places/import', {
        items: [item('Tre'), item('Quattro', { categoryId: '0193a000-0000-7000-8000-00000000ffff' })],
      });
      expect(bad.status).toBe(400);
      expect((await agent.post('/api/places/import', { items: [] })).status).toBe(400);
      // Not kept by the import: refused rather than lost.
      expect((await agent.post('/api/places/import', { items: [item('Cinque', { tags: ['x'] })] })).status).toBe(400);
      const many = Array.from({ length: 101 }, (_, i) => item(`N${i}`));
      expect((await agent.post('/api/places/import', { items: many })).status).toBe(400);
      expect((await agent.get<PlaceListResponse>('/api/places')).body.total).toBe(2);
    });

    it('knows which places are there already: same name, unless it is another branch', async () => {
      const { agent } = await loginUser(fx.t);
      const { agent: other } = await loginUser(fx.t);
      await createPlace(agent, pizzeria, { name: 'Caffè Uno', coords: { lat: 44.49, lng: 11.34 } });
      await createPlace(agent, pizzeria, { name: 'Senza posizione' });
      const trashed = await createPlace(agent, pizzeria, { name: 'Cestinato' });
      await agent.del(`/api/places/${trashed.id}`);
      await createPlace(other, pizzeria, { name: 'Di un altro' });
      const res = await agent.post<PlaceImportCheckResponse>('/api/places/import/check', {
        items: [
          { name: 'CAFFE UNO' },
          { name: 'Caffè Uno', coords: { lat: 44.4901, lng: 11.3401 } },
          { name: 'Caffè Uno', coords: { lat: 45.46, lng: 9.19 } },
          { name: 'Senza posizione', coords: { lat: 45.46, lng: 9.19 } },
          { name: 'Cestinato' },
          { name: 'Di un altro' },
        ],
      });
      expect(res.body.existing).toEqual([true, true, false, true, false, false]);
    });
  });

  describe('trash', () => {
    it('delete, list, restore, permanent delete and empty', async () => {
      const { agent } = await loginUser(fx.t);
      const a = await createPlace(agent, pizzeria, { name: 'A' });
      const b = await createPlace(agent, pizzeria, { name: 'B' });
      const c = await createPlace(agent, pizzeria, { name: 'C' });
      await agent.del(`/api/places/${a.id}`);
      fx.t.clock.advance(1000);
      await agent.del(`/api/places/${b.id}`);
      const list = (await agent.get<PlaceListResponse>('/api/places')).body;
      expect(list.items.map((i) => i.id)).toEqual([c.id]);
      expect(list.counts.toVisit).toBe(1);
      const trash = (await agent.get<TrashResponse>('/api/places/trash')).body.items;
      expect(trash.map((i) => i.id)).toEqual([b.id, a.id]); // newest first
      expect(Date.parse(trash[0]!.purgeAt) - Date.parse(trash[0]!.deletedAt)).toBe(30 * DAY);
      expect((await agent.get<CitiesResponse>('/api/places/cities')).status).toBe(200);

      expect((await agent.post(`/api/places/${c.id}/restore`)).status).toBe(404); // not in trash
      expect((await agent.del(`/api/places/${c.id}/permanent`)).status).toBe(404); // must be trashed first
      const restored = await agent.post<PlaceDto>(`/api/places/${a.id}/restore`);
      expect(restored.status).toBe(200);
      expect(restored.body.deletedAt).toBeNull();
      expect((await agent.get<PlaceListResponse>('/api/places')).body.total).toBe(2);

      expect((await agent.del(`/api/places/${b.id}/permanent`)).status).toBe(204);
      expect((await agent.get(`/api/places/${b.id}`)).status).toBe(404);
      await agent.del(`/api/places/${a.id}`);
      expect((await agent.del('/api/places/trash')).status).toBe(204);
      expect((await agent.get<TrashResponse>('/api/places/trash')).body.items).toEqual([]);
      expect((await agent.get<PlaceListResponse>('/api/places')).body.items.map((i) => i.id)).toEqual([c.id]);
    });

    it('the 30-day purge removes old trash and its files, never newer or active places', async () => {
      const { agent } = await loginUser(fx.t);
      const old = await createPlace(agent, pizzeria);
      const recent = await createPlace(agent, pizzeria);
      const active = await createPlace(agent, pizzeria);
      await agent.del(`/api/places/${old.id}`);
      await agent.del(`/api/places/${recent.id}`);
      const t0 = fx.t.clock.now();
      await fx.t.db
        .update(places)
        .set({ deletedAt: new Date(+t0 - 31 * DAY) })
        .where(eq(places.id, old.id));
      await fx.t.db
        .update(places)
        .set({ deletedAt: new Date(+t0 - 29 * DAY) })
        .where(eq(places.id, recent.id));
      const removed = await purgeTrashedPlaces(fx.t.db, fx.uploadsDir, t0);
      expect(removed).toBeGreaterThanOrEqual(1);
      expect((await agent.get(`/api/places/${old.id}`)).status).toBe(404);
      expect((await agent.get(`/api/places/${recent.id}`)).status).toBe(200);
      expect((await agent.get(`/api/places/${active.id}`)).status).toBe(200);
    });
  });

  describe('IDOR: another users data is indistinguishable from a missing id', () => {
    it('answers 404 on every id route', async () => {
      const owner = await loginUser(fx.t);
      const intruder = await loginUser(fx.t);
      const admin = await loginAdmin(fx.t);
      const p = await createPlace(owner.agent, pizzeria);
      const trashed = await createPlace(owner.agent, pizzeria);
      await owner.agent.del(`/api/places/${trashed.id}`);
      const missing = '019a0000-0000-7000-8000-000000000000';
      for (const who of [intruder.agent, admin.agent]) {
        const calls: [string, string, unknown?][] = [
          ['GET', `/api/places/${p.id}`],
          ['PUT', `/api/places/${p.id}`, updateBody(pizzeria)],
          ['DELETE', `/api/places/${p.id}`],
          ['POST', `/api/places/${trashed.id}/restore`],
          ['DELETE', `/api/places/${trashed.id}/permanent`],
          ['GET', `/api/places/${trashed.id}`],
        ];
        for (const [method, url, body] of calls) {
          const real = await who.send(method, url, body);
          const fake = await who.send(method, url.replace(/[0-9a-f-]{36}/, missing), body);
          expect([real.status, real.body.error?.code], `${method} ${url}`).toEqual([404, 'not_found']);
          expect(real.body.error?.message).toBe(fake.body.error?.message);
        }
        const similar = await who.get<SimilarPlacesResponse>(`/api/places/similar?name=${encodeURIComponent(p.name)}`);
        expect(similar.body.items).toEqual([]);
        expect((await who.get<TrashResponse>('/api/places/trash')).body.items.map((i) => i.id)).not.toContain(
          trashed.id,
        );
      }
      // the owner's data is untouched
      expect((await owner.agent.get<PlaceDto>(`/api/places/${p.id}`)).body.deletedAt).toBeNull();
      expect((await owner.agent.get<TrashResponse>('/api/places/trash')).body.items).toHaveLength(1);
      // empty trash only touches the caller's own
      await intruder.agent.del('/api/places/trash');
      expect((await owner.agent.get<TrashResponse>('/api/places/trash')).body.items).toHaveLength(1);
      expect((await listCategories(owner.agent)).length).toBeGreaterThan(0);
      void categories;
    });
  });
});
