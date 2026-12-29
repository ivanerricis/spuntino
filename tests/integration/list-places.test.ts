/** Shared lists: the places in them, and whose opinions show. */
import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CategoryDto } from '@shared/categories';
import type {
  ListOwnPlacesResponse,
  ListPlaceDetail,
  ListPlaceInput,
  ListSaveResponse,
  ListVisitInput,
  ListVisitResponse,
} from '@shared/lists';
import type { PhotoDto, PlaceDto } from '@shared/places';
import { listPlaces, users } from '../../src/server/db/schema';
import {
  addVisit,
  createPlace,
  loginAdmin,
  loginUser,
  makeImage,
  seededSub,
  setupApi,
  type ApiFixture,
} from './helpers/api';
import { testDatabaseUrl } from './helpers/db';
import { addOwn, getIndex, getList, getPlaces, getRow, listOf, type Person } from './helpers/lists';

describe.skipIf(!testDatabaseUrl)('shared lists: places and opinions', { timeout: 60_000 }, () => {
  let fx: ApiFixture;
  let pizzeria: string;
  let gelateria: string;
  let macro: string;
  beforeAll(async () => {
    fx = await setupApi({ database: 'listplaces' });
    pizzeria = await seededSub(fx.t, 'pizzeria');
    gelateria = await seededSub(fx.t, 'gelateria');
    macro = await seededSub(fx.t, 'cibo');
  }, 60_000);
  afterAll(async () => fx?.close());

  const rowBody = (over: Partial<ListPlaceInput> = {}): ListPlaceInput => ({
    name: 'Da Gino',
    categoryId: pizzeria,
    ...over,
  });
  const post = async (p: Person, listId: string, over: Partial<ListPlaceInput> = {}) =>
    (await p.agent.post<ListPlaceDetail>(`/api/lists/${listId}/places`, rowBody(over))).body;
  const visited = (p: Person, over: Record<string, unknown> = {}) =>
    createPlace(p.agent, pizzeria, { name: 'Da Gino', city: 'Padova', status: 'visited', rating: 4, ...over });
  const onlyRow = async (p: Person, listId: string) => (await getPlaces(p.agent, listId)).items[0]!;
  const trash = (p: Person, placeId: string) => p.agent.del(`/api/places/${placeId}`);

  describe('adding from one’s own places', () => {
    it('copies the common data only, and a personal category as its macro', async () => {
      const { owner, members, id } = await listOf(fx.t, 1);
      const { body: personal } = await owner.agent.post<CategoryDto>('/api/categories/personal', {
        parentId: macro,
        name: 'SEGRETA-CATEGORIA',
        icon: 'Star',
      });
      const own = await createPlace(owner.agent, personal.id, {
        name: 'Da Gino',
        city: 'Padova',
        address: 'Via Roma 1',
        phone: '049 123',
        website: 'https://gino.example',
        mapUrl: 'https://maps.example/gino',
        coords: { lat: 45.4, lng: 11.8 },
        notes: 'NOTA-SEGRETA',
        tags: ['ETICHETTA-SEGRETA'],
      });
      expect(await addOwn(owner.agent, id, [own.id])).toEqual({ added: 1, linked: 0, alreadyThere: 0 });
      const listRow = await onlyRow(members[0]!, id);
      expect(listRow).toMatchObject({
        name: 'Da Gino',
        city: 'Padova',
        address: 'Via Roma 1',
        phone: '049 123',
        website: 'https://gino.example',
        mapUrl: 'https://maps.example/gino',
        coords: { lat: 45.4, lng: 11.8 },
        categoryId: macro,
        addedBy: { userId: owner.id },
        myPlaceId: null,
        opinions: [],
        tried: false,
      });
      // Nothing private reaches the others, whatever field it might hide in.
      const everything = JSON.stringify([
        listRow,
        await getRow(members[0]!.agent, id, listRow.id),
        await getIndex(members[0]!.agent),
        await getList(members[0]!.agent, id),
      ]);
      for (const secret of ['SEGRETA-CATEGORIA', 'NOTA-SEGRETA', 'ETICHETTA-SEGRETA', personal.id, own.id]) {
        expect(everything, secret).not.toContain(secret);
      }
      // A copy: changing one's own place leaves the list as it was.
      await owner.agent.put(`/api/places/${own.id}`, { name: 'Altro nome', categoryId: personal.id });
      expect((await onlyRow(owner, id)).name).toBe('Da Gino');
      expect(await onlyRow(owner, id)).toMatchObject({ myPlaceId: own.id });
    });

    it('puts the same place of two people in one row, and says what happened', async () => {
      const { owner, members, id } = await listOf(fx.t, 1);
      const other = members[0]!;
      const mine = await createPlace(owner.agent, pizzeria, { name: 'Caffè Roma', city: 'Forlì' });
      const twin = await createPlace(owner.agent, pizzeria, { name: 'caffe roma', city: 'forli' });
      const elsewhere = await createPlace(owner.agent, pizzeria, { name: 'Caffè Roma', city: 'Padova' });
      const gone = await createPlace(owner.agent, pizzeria, { name: 'Cestinato' });
      await trash(owner, gone.id);
      const foreign = await createPlace(other.agent, pizzeria, { name: 'Non tuo' });
      expect(await addOwn(owner.agent, id, [mine.id, twin.id, elsewhere.id, gone.id, foreign.id, mine.id])).toEqual({
        added: 2,
        linked: 0,
        alreadyThere: 1,
      });
      const theirs = await createPlace(other.agent, gelateria, { name: 'CAFFÈ ROMA', city: 'Forlì' });
      const check = async (p: Person) => (await p.agent.get<ListOwnPlacesResponse>(`/api/lists/${id}/own-places`)).body;
      expect(await check(other)).toEqual({ inList: [], matching: [theirs.id] });
      expect((await check(owner)).inList.sort()).toEqual([mine.id, twin.id, elsewhere.id].sort());
      expect(await addOwn(other.agent, id, [theirs.id])).toEqual({ added: 0, linked: 1, alreadyThere: 0 });
      expect(await addOwn(other.agent, id, [theirs.id])).toEqual({ added: 0, linked: 0, alreadyThere: 1 });
      expect(await check(other)).toEqual({ inList: [theirs.id], matching: [] });
      expect((await getPlaces(owner.agent, id)).items).toHaveLength(2);
      const bad = await owner.agent.post(`/api/lists/${id}/places/from-own`, {
        placeIds: Array.from({ length: 101 }, () => mine.id),
      });
      expect(bad.status).toBe(400);
    });

    it('two people adding the same place at once still make one row', async () => {
      const { owner, members, id } = await listOf(fx.t, 1);
      const a = await visited(owner);
      const b = await visited(members[0]!);
      await Promise.all([addOwn(owner.agent, id, [a.id]), addOwn(members[0]!.agent, id, [b.id])]);
      expect((await getPlaces(owner.agent, id)).items).toHaveLength(1);
    });
  });

  describe('new, edit, remove', () => {
    it('takes a common macro or subcategory, never a personal or archived one', async () => {
      const { owner, members, id } = await listOf(fx.t, 1);
      const { body: personal } = await owner.agent.post<CategoryDto>('/api/categories/personal', {
        parentId: macro,
        name: 'Mia',
        icon: 'Star',
      });
      const admin = await loginAdmin(fx.t);
      const make = async (parentId: string | null, name: string) =>
        (await admin.agent.post<CategoryDto>('/api/admin/categories', { parentId, name, icon: 'Star' })).body.id;
      const oldMacro = await make(null, `macro ${id}`);
      const oldSub = await make(oldMacro, `sub ${id}`);
      const inOld = await post(owner, id, { name: 'Vecchio', categoryId: oldSub });
      await admin.agent.patch(`/api/admin/categories/${oldMacro}`, { archived: true });
      for (const categoryId of [personal.id, oldSub, oldMacro, '01890000-0000-7000-8000-000000000000']) {
        const res = await owner.agent.post(`/api/lists/${id}/places`, rowBody({ categoryId }));
        expect([res.status, res.body.error?.fields]).toEqual([400, { categoryId: 'places.errors.category_invalid' }]);
      }
      expect((await post(owner, id, { categoryId: macro })).categoryId).toBe(macro);
      // Anybody edits; the category it has may stay even if archived since.
      const edit = await members[0]!.agent.put<ListPlaceDetail>(
        `/api/lists/${id}/places/${inOld.id}`,
        rowBody({ name: 'Nuovo nome', categoryId: oldSub, phone: '049 1' }),
      );
      expect(edit.body).toMatchObject({ name: 'Nuovo nome', phone: '049 1', addedBy: { userId: owner.id } });
      const kept = await owner.agent.put<ListPlaceDetail>(
        `/api/lists/${id}/places/${inOld.id}`,
        rowBody({ categoryId: oldSub }),
      );
      expect(kept.body.phone).toBe('049 1');
    });

    it('undoes a removal with everybody’s links, within a day', async () => {
      const { owner, members, id } = await listOf(fx.t, 1, { ownerShares: true, othersShare: true });
      const other = members[0]!;
      const a = await visited(owner);
      const b = await visited(other, { rating: 2 });
      await addOwn(owner.agent, id, [a.id]);
      await addOwn(other.agent, id, [b.id]);
      const listRow = await onlyRow(owner, id);
      const url = `/api/lists/${id}/places/${listRow.id}`;
      expect((await other.agent.del(url)).status).toBe(204);
      expect((await getPlaces(owner.agent, id)).items).toEqual([]);
      expect((await getList(owner.agent, id)).placeCount).toBe(0);
      expect((await getIndex(owner.agent)).lists[0]).toMatchObject({ placeCount: 0, triedCount: 0 });
      expect((await owner.agent.get(url)).status).toBe(404);
      expect((await owner.agent.del(url)).status).toBe(404);
      const back = await owner.agent.post<ListPlaceDetail>(`${url}/restore`);
      expect(back.body.opinions.map((o) => o.person.userId)).toEqual([owner.id, other.id]);
      expect((await owner.agent.post(`${url}/restore`)).status).toBe(200);
      await other.agent.del(url);
      await fx.t.db
        .update(listPlaces)
        .set({ removedAt: new Date(fx.t.clock.now().getTime() - 25 * 3_600_000) })
        .where(eq(listPlaces.id, listRow.id));
      expect((await owner.agent.post(`${url}/restore`)).status).toBe(404);
      // Added again while a removed row still holds the link: a new row takes it.
      expect(await addOwn(owner.agent, id, [a.id])).toEqual({ added: 1, linked: 0, alreadyThere: 0 });
      expect(await onlyRow(owner, id)).toMatchObject({ myPlaceId: a.id });
    });

    it('filters by tried and searches name and city', async () => {
      const { owner, members, id } = await listOf(fx.t, 1);
      const a = await visited(owner);
      await addOwn(owner.agent, id, [a.id]);
      fx.t.clock.advance(1000);
      await post(members[0]!, id, { name: 'Gelateria Già', city: 'Forlì' });
      const names = async (query: string) => (await getPlaces(owner.agent, id, query)).items.map((p) => p.name);
      expect(await names('')).toEqual(['Gelateria Già', 'Da Gino']);
      expect(await names('?status=tried')).toEqual(['Da Gino']);
      expect(await names('?status=to_try')).toEqual(['Gelateria Già']);
      expect(await names('?q=FORLI')).toEqual(['Gelateria Già']);
      expect(await names('?q=gino&status=to_try')).toEqual([]);
      expect((await getPlaces(owner.agent, id, '?q=nulla')).counts).toEqual({ tried: 1, toTry: 1 });
      expect((await owner.agent.get(`/api/lists/${id}/places?status=visited`)).status).toBe(400);
    });
  });

  describe('making a row one’s own', () => {
    it('saves it among mine, asking for a subcategory when the row has none to use', async () => {
      const { owner, members, id } = await listOf(fx.t, 1);
      const other = members[0]!;
      const made = await post(owner, id, { categoryId: macro, city: 'Padova', phone: '049' });
      const url = `/api/lists/${id}/places/${made.id}/save`;
      const need = await other.agent.post(url, {});
      expect([need.status, need.body.error?.fields]).toEqual([400, { categoryId: 'places.errors.category_required' }]);
      const wrong = await other.agent.post(url, { categoryId: macro });
      expect(wrong.body.error?.fields).toEqual({ categoryId: 'places.errors.category_invalid' });
      const saved = await other.agent.post<ListSaveResponse>(url, { categoryId: pizzeria });
      expect(saved.status).toBe(201);
      const again = await other.agent.post<ListSaveResponse>(url, { categoryId: gelateria });
      expect([again.status, again.body]).toEqual([200, saved.body]);
      const { body: place } = await other.agent.get<PlaceDto>(`/api/places/${saved.body.placeId}`);
      expect(place).toMatchObject({ name: 'Da Gino', status: 'to_visit', city: 'Padova', phone: '049', tags: [] });
      expect((await other.agent.get<{ total: number }>('/api/places?q=padova')).body.total).toBe(1);
      expect((await getRow(other.agent, id, made.id)).myPlaceId).toBe(saved.body.placeId);
      // A subcategory on the row is enough.
      const sub = await post(owner, id, { name: 'Sub' });
      expect((await other.agent.post(`/api/lists/${id}/places/${sub.id}/save`, {})).status).toBe(201);
      // In the trash it counts as not mine: saved again, the new place takes its spot.
      await trash(other, saved.body.placeId);
      expect((await getRow(other.agent, id, made.id)).myPlaceId).toBeNull();
      const fresh = await other.agent.post<ListSaveResponse>(url, { categoryId: pizzeria });
      expect(fresh.status).toBe(201);
      expect((await getRow(other.agent, id, made.id)).myPlaceId).toBe(fresh.body.placeId);
    });

    it('marks it visited with place, visit and link together, or nothing', async () => {
      const { owner, members, id } = await listOf(fx.t, 1, { othersShare: true });
      const other = members[0]!;
      const made = await post(owner, id);
      const url = `/api/lists/${id}/places/${made.id}/visit`;
      expect((await other.agent.post(url, { visit: { rating: 9 } })).status).toBe(400);
      const count = async () => (await other.agent.get<{ total: number }>('/api/places')).body.total;
      expect(await count()).toBe(0);
      const body: ListVisitInput = { visit: { rating: 4.5, review: 'Ottima', spent: 12 } };
      const done = await other.agent.post<ListVisitResponse>(url, body);
      expect(done.status).toBe(201);
      const { body: place } = await other.agent.get<PlaceDto>(`/api/places/${done.body.placeId}`);
      expect(place).toMatchObject({ status: 'visited', rating: 4.5, visits: [{ id: done.body.visitId, spent: 12 }] });
      const twice = await other.agent.post(url, body);
      expect([twice.status, twice.body.error?.code]).toEqual([409, 'list_place_linked']);
      expect(await count()).toBe(1);
      expect((await getRow(owner.agent, id, made.id)).opinions).toMatchObject([{ rating: 4.5 }]);
    });

    it('links and unlinks an own place, and suggests one with the same name and city', async () => {
      const { owner, members, id } = await listOf(fx.t, 1);
      const other = members[0]!;
      const made = await post(owner, id, { city: 'Padova' });
      const second = await post(owner, id, { name: 'Altro' });
      const own = await visited(other);
      expect((await getRow(other.agent, id, made.id)).suggestion).toEqual({
        placeId: own.id,
        name: 'Da Gino',
        city: 'Padova',
      });
      const link = (rowId: string, placeId: string) =>
        other.agent.put<ListPlaceDetail>(`/api/lists/${id}/places/${rowId}/link`, { placeId });
      expect((await link(made.id, own.id)).body).toMatchObject({ myPlaceId: own.id, suggestion: null, tried: true });
      // One own place is one row: linked elsewhere, it moves.
      expect((await link(second.id, own.id)).body.myPlaceId).toBe(own.id);
      expect((await getRow(other.agent, id, made.id)).myPlaceId).toBeNull();
      const theirs = await visited(owner);
      expect((await link(made.id, theirs.id)).status).toBe(404);
      const off = await other.agent.del<ListPlaceDetail>(`/api/lists/${id}/places/${second.id}/link`);
      expect(off.body).toMatchObject({ myPlaceId: null, tried: false });
    });
  });

  describe('opinions', () => {
    /** The owner looks; the member has a visited place with a photo, a receipt, money, notes and tags. */
    async function setup(share = true) {
      const { owner, members, id } = await listOf(fx.t, 1, { othersShare: share });
      const other = members[0]!;
      const own = await visited(other, {
        rating: 5,
        review: 'La migliore',
        visitedOn: '2026-05-01',
        spent: 77.77,
        currency: 'CHF',
        tags: ['ETICHETTA-SEGRETA'],
      });
      await other.agent.put(`/api/places/${own.id}`, {
        name: 'Da Gino',
        city: 'Padova',
        categoryId: pizzeria,
        notes: 'NOTA-SEGRETA',
      });
      const visitId = own.visits[0]!.id;
      const photo = (
        await other.agent.upload(`/api/visits/${visitId}/photos`, await makeImage('jpeg'))
      ).json() as unknown as PhotoDto;
      const placePhoto = (
        await other.agent.upload(`/api/places/${own.id}/photos`, await makeImage('jpeg'))
      ).json() as unknown as PhotoDto;
      expect(
        (await other.agent.upload(`/api/visits/${visitId}/receipt`, await makeImage('jpeg'), { method: 'PUT' })).status,
      ).toBe(200);
      await addOwn(other.agent, id, [own.id]);
      const rowId = (await onlyRow(owner, id)).id;
      return { owner, other, id, own, rowId, photo, placePhoto };
    }

    /** What the owner can tell about the row from every route. */
    const seen = async (s: Awaited<ReturnType<typeof setup>>) => ({
      tried: (await getPlaces(s.owner.agent, s.id, '?status=tried')).items.length,
      toTry: (await getPlaces(s.owner.agent, s.id, '?status=to_try')).items.length,
      counts: (await getPlaces(s.owner.agent, s.id)).counts,
      index: (await getIndex(s.owner.agent)).lists[0]!.triedCount,
      summary: (await onlyRow(s.owner, s.id)).opinions.length,
      detail: (await getRow(s.owner.agent, s.id, s.rowId)).opinions.length,
      photo: (await s.owner.agent.raw('GET', `/api/lists/${s.id}/photos/${s.photo.id}`)).status,
    });
    const SHOWN = { tried: 1, toTry: 0, counts: { tried: 1, toTry: 0 }, index: 1, summary: 1, detail: 1, photo: 200 };
    const HIDDEN = { tried: 0, toTry: 1, counts: { tried: 0, toTry: 1 }, index: 0, summary: 0, detail: 0, photo: 404 };

    it('show rating, review, day and visit photos of who shares, never money, receipts, notes or tags', async () => {
      const s = await setup();
      expect(await seen(s)).toEqual(SHOWN);
      const detail = await getRow(s.owner.agent, s.id, s.rowId);
      expect(detail.opinions).toMatchObject([
        {
          person: { userId: s.other.id, name: s.other.username },
          rating: 5,
          visits: [{ visitedOn: '2026-05-01', rating: 5, review: 'La migliore' }],
        },
      ]);
      expect(Object.keys(detail.opinions[0]!.visits[0]!).sort()).toEqual([
        'id',
        'photos',
        'rating',
        'review',
        'visitedOn',
      ]);
      expect((await onlyRow(s.owner, s.id)).opinions).toEqual([{ userId: s.other.id, rating: 5, visitCount: 1 }]);
      const [shown] = detail.opinions[0]!.visits[0]!.photos;
      for (const url of [shown!.url, shown!.thumbUrl]) {
        const res = await s.owner.agent.raw('GET', url);
        expect(res.status).toBe(200);
        expect(res.headers.get('cache-control')).toBe('private, no-store');
        expect((await sharp(res.bytes).metadata()).format).toBe('webp');
      }
      expect(detail.opinions[0]!.visits[0]!.photos).toHaveLength(1);
      // The place's own photo is no opinion, and the owner-only address stays closed.
      expect((await s.owner.agent.raw('GET', `/api/lists/${s.id}/photos/${s.placePhoto.id}`)).status).toBe(404);
      expect((await s.owner.agent.raw('GET', s.photo.url)).status).toBe(404);
      const everything = JSON.stringify([
        detail,
        await getPlaces(s.owner.agent, s.id),
        await getIndex(s.owner.agent),
        await getList(s.owner.agent, s.id),
      ]);
      for (const secret of ['77.77', 'CHF', 'receipt', 'spent', 'NOTA-SEGRETA', 'ETICHETTA-SEGRETA', s.own.id]) {
        expect(everything, secret).not.toContain(secret);
      }
    });

    it('cannot be told apart from never having been there, when not shared', async () => {
      const s = await setup(false);
      expect(await seen(s)).toEqual(HIDDEN);
      // The same list with the same place never visited answers the same.
      const plain = await listOf(fx.t, 1);
      const unvisited = await createPlace(plain.members[0]!.agent, pizzeria, { name: 'Da Gino', city: 'Padova' });
      await addOwn(plain.members[0]!.agent, plain.id, [unvisited.id]);
      const shape = async (owner: Person, listId: string) => {
        const list = await getPlaces(owner.agent, listId);
        const { id, addedBy: _, createdAt: _c, updatedAt: _u, ...rest } = list.items[0]!;
        const { id: _i, addedBy: _a, createdAt: _d, updatedAt: _e, ...detail } = await getRow(owner.agent, listId, id);
        const { triedCount, placeCount, newCount } = (await getIndex(owner.agent)).lists[0]!;
        return { rest, detail, counts: list.counts, index: { triedCount, placeCount, newCount } };
      };
      expect(await shape(s.owner, s.id)).toEqual(await shape(plain.owner, plain.id));
      // Their own opinion is still theirs to see.
      expect((await getRow(s.other.agent, s.id, s.rowId)).opinions).toHaveLength(1);
      expect((await onlyRow(s.other, s.id)).tried).toBe(true);
      expect((await s.other.agent.raw('GET', `/api/lists/${s.id}/photos/${s.photo.id}`)).status).toBe(200);
    });

    it('go away with the switch, a disabled account, the trash and leaving', async () => {
      const s = await setup();
      const sharing = (shareOpinions: boolean) => s.other.agent.put(`/api/lists/${s.id}/sharing`, { shareOpinions });
      await sharing(false);
      expect(await seen(s)).toEqual(HIDDEN);
      await sharing(true);
      expect(await seen(s)).toEqual(SHOWN);

      for (const status of ['disabled', 'active'] as const) {
        await fx.t.db.update(users).set({ status }).where(eq(users.id, s.other.id));
        expect(await seen(s)).toEqual(status === 'active' ? SHOWN : HIDDEN);
      }
      await trash(s.other, s.own.id);
      expect(await seen(s)).toEqual(HIDDEN);
      expect((await getRow(s.other.agent, s.id, s.rowId)).opinions).toEqual([]);
      await s.other.agent.post(`/api/places/${s.own.id}/restore`);
      expect(await seen(s)).toEqual(SHOWN);

      // Deleted for good: the link goes with the place.
      const extra = await createPlace(s.other.agent, pizzeria, { name: 'Effimero', status: 'visited', rating: 4 });
      await addOwn(s.other.agent, s.id, [extra.id]);
      await trash(s.other, extra.id);
      expect((await s.other.agent.del(`/api/places/${extra.id}/permanent`)).status).toBe(204);
      expect((await getPlaces(s.owner.agent, s.id)).counts).toEqual({ tried: 1, toTry: 1 });
      await s.owner.agent.del(`/api/lists/${s.id}/places/${(await onlyRow(s.owner, s.id)).id}`);

      expect((await s.other.agent.post(`/api/lists/${s.id}/leave`)).status).toBe(204);
      expect(await seen(s)).toEqual(HIDDEN);
      expect((await onlyRow(s.owner, s.id)).addedBy).toMatchObject({ userId: s.other.id });
    });

    it('come back only after linking again for who left and returned', async () => {
      const s = await setup();
      await s.owner.agent.del(`/api/lists/${s.id}/members/${s.other.id}`);
      expect(await seen(s)).toEqual(HIDDEN);
      const again = await s.owner.agent.post<{ token: string }>(`/api/lists/${s.id}/link`);
      await s.other.agent.post('/api/lists/link/join', { token: again.body.token, shareOpinions: true });
      expect(await seen(s)).toEqual(HIDDEN);
    });
  });

  describe('photos of the members', () => {
    it('are served under the list, to members only and never cached', async () => {
      const { owner, members, id } = await listOf(fx.t, 1);
      const other = members[0]!;
      const avatar = `/api/lists/${id}/members/${other.id}/avatar`;
      expect((await owner.agent.raw('GET', avatar)).status).toBe(404);
      await other.agent.upload('/api/profile/avatar/photo', await makeImage('jpeg'));
      const person = (await getList(owner.agent, id)).members.find((m) => m.userId === other.id)!;
      expect(person.avatar.photoUrl).toMatch(new RegExp(`^${avatar}\\?v=`));
      const res = await owner.agent.raw('GET', person.avatar.photoUrl!);
      expect([res.status, res.headers.get('cache-control')]).toEqual([200, 'private, no-store']);
      // Gone from the list: the name stays on what they added, the photo does not.
      await post(other, id);
      await other.agent.post(`/api/lists/${id}/leave`);
      expect((await onlyRow(owner, id)).addedBy?.avatar).toEqual({
        kind: 'initials',
        illustration: null,
        photoUrl: null,
      });
      expect((await owner.agent.raw('GET', avatar)).status).toBe(404);
      const outsider = await loginUser(fx.t);
      expect((await outsider.agent.raw('GET', avatar)).status).toBe(404);
    });

    it('a missing file is a 404, and visits without photos are fine', async () => {
      const { owner, id } = await listOf(fx.t, 0);
      const own = await visited(owner);
      await addVisit(owner.agent, own.id, { rating: 2 });
      await addOwn(owner.agent, id, [own.id]);
      const listRow = await onlyRow(owner, id);
      expect(listRow.opinions).toEqual([{ userId: owner.id, rating: 3, visitCount: 2 }]);
      expect((await getRow(owner.agent, id, listRow.id)).opinions[0]!.visits).toHaveLength(2);
      expect((await owner.agent.raw('GET', `/api/lists/${id}/photos/${listRow.id}`)).status).toBe(404);
    });
  });
});
