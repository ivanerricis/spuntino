/** The copy of the shared lists on the device: only the caller's lists, and nothing of what others think. */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ListPlaceDetail, ListsResponse } from '@shared/lists';
import { listPlaceFromCopy, listPlacesFromCopy, listsIndexFromCopy } from '@shared/local-lists';
import type {
  OfflineDetailsResponse,
  OfflineList,
  OfflineListsDetailsResponse,
  OfflineListsIndexResponse,
} from '@shared/offline';
import type { PhotoDto, PlaceDto } from '@shared/places';
import { users } from '../../src/server/db/schema';
import { addVisit, createPlace, loginUser, makeImage, seededSub, setupApi, type ApiFixture } from './helpers/api';
import { testDatabaseUrl } from './helpers/db';
import { addOwn, createList, getIndex, getPlaces, getRow, joinList, listOf, type Person } from './helpers/lists';

describe.skipIf(!testDatabaseUrl)('shared lists: the copy on the device', { timeout: 60_000 }, () => {
  let fx: ApiFixture;
  let pizzeria: string;
  beforeAll(async () => {
    fx = await setupApi();
    pizzeria = await seededSub(fx.t, 'pizzeria');
  }, 60_000);
  afterAll(async () => fx?.close());

  const index = async (who: Person) => (await who.agent.get<OfflineListsIndexResponse>('/api/lists/offline')).body;
  const details = async (who: Person, ids: string[]) =>
    (await who.agent.get<OfflineListsDetailsResponse>(`/api/lists/offline/details?ids=${ids.join(',')}`)).body;
  const copyOf = async (who: Person, id: string) => (await details(who, [id])).items[0]!.list;
  const versionOf = async (who: Person, id: string) => (await index(who)).items.find((i) => i.id === id)!.version;
  const rowsOf = async (who: Person, id: string) => (await getPlaces(who.agent, id)).items;
  const myPlaces = async (who: Person) => {
    const { items } = (await who.agent.get<{ items: { id: string }[] }>('/api/places/offline')).body;
    if (!items.length) return [];
    const ids = items.map((i) => i.id).join(',');
    return (await who.agent.get<OfflineDetailsResponse>(`/api/places/offline/details?ids=${ids}`)).body.items.map(
      (i) => i.place,
    );
  };

  it('has nothing of what the others think, with everybody sharing', async () => {
    const { owner, members, id } = await listOf(fx.t, 1, { ownerShares: true, othersShare: true });
    const other = members[0]!;
    const theirs = await createPlace(other.agent, pizzeria, {
      name: 'Da Gino',
      status: 'visited',
      rating: 2.5,
      review: 'SEGRETO-RECENSIONE',
      visitedOn: '2019-03-07',
      spent: 4242,
      currency: 'EUR',
      tags: ['SEGRETO-TAG'],
    });
    const visitId = theirs.visits[0]!.id;
    const uploaded = await other.agent.upload(`/api/visits/${visitId}/photos`, await makeImage('jpeg'));
    expect(uploaded.status).toBe(201);
    const photo = uploaded.json() as unknown as PhotoDto;
    await addOwn(other.agent, id, [theirs.id]);
    // The others do see them, online.
    const row = (await rowsOf(owner, id))[0]!;
    expect(row.tried).toBe(true);
    expect((await getRow(owner.agent, id, row.id)).opinions).toHaveLength(1);

    const res = await owner.agent.get<OfflineListsDetailsResponse>(`/api/lists/offline/details?ids=${id}`);
    const raw = JSON.stringify([res.body, await index(owner)]);
    for (const secret of ['SEGRETO', theirs.id, visitId, photo.id, '2019-03-07', '4242']) {
      expect(raw).not.toContain(secret);
    }
    expect(raw).not.toMatch(/rating|review|opinion[^sS]|"opinions"|photos|visit|tried|counts|links|isNew|\/api\//i);
    const list = res.body.items[0]!.list;
    expect(Object.keys(list).sort()).toEqual(['id', 'isOwner', 'members', 'name', 'places', 'shareOpinions']);
    expect(Object.keys(list.places[0]!).sort()).toEqual([
      'addedBy',
      'address',
      'categoryId',
      'city',
      'coords',
      'createdAt',
      'id',
      'mapUrl',
      'myPlaceId',
      'name',
      'phone',
      'updatedAt',
      'website',
    ]);
    expect(list.places[0]!.myPlaceId).toBeNull();
    // Their own copy has which of their places it is.
    expect((await copyOf(other, id)).places[0]!.myPlaceId).toBe(theirs.id);
  });

  it('keeps names but no pictures of people', async () => {
    const { owner, members, id } = await listOf(fx.t, 2);
    await fx.t.db
      .update(users)
      .set({ avatarKind: 'photo', avatarKey: 'k'.repeat(32) })
      .where(eq(users.id, members[0]!.id));
    const place = await createPlace(members[0]!.agent, pizzeria, { name: 'Di chi esce' });
    await addOwn(members[0]!.agent, id, [place.id]);
    const list = await copyOf(owner, id);
    expect(list.members).toHaveLength(3);
    const photographed = list.members.find((m) => m.userId === members[0]!.id)!;
    expect(photographed.avatar).toEqual({ kind: 'initials', illustration: null, photoUrl: null });
    expect(list.places[0]!.addedBy!.avatar.photoUrl).toBeNull();

    // Gone from the list: who added the place is still named, without picture.
    await members[0]!.agent.post(`/api/lists/${id}/leave`);
    const after = await copyOf(owner, id);
    expect(after.members).toHaveLength(2);
    expect(after.places[0]!.addedBy).toMatchObject({ userId: members[0]!.id, avatar: { photoUrl: null } });
  });

  it('gives only the lists of the caller: a stranger and a removed member get nothing', async () => {
    const { owner, members, id } = await listOf(fx.t, 1);
    const stranger = await loginUser(fx.t);
    expect(await index(stranger)).toEqual({ userId: stranger.id, items: [] });
    // Same answer as for a list that does not exist.
    expect(await details(stranger, [id])).toEqual(await details(stranger, [crypto.randomUUID()]));
    const theirs = await createList(stranger.agent, 'Sua');
    expect((await details(stranger, [id, theirs.id])).items.map((i) => i.list.id)).toEqual([theirs.id]);

    const member = members[0]!;
    expect((await index(member)).items.map((i) => i.id)).toEqual([id]);
    await owner.agent.del(`/api/lists/${id}/members/${member.id}`);
    expect((await index(member)).items).toEqual([]);
    expect((await details(member, [id])).items).toEqual([]);
    expect((await fx.t.agent().get('/api/lists/offline')).status).toBe(401);
  });

  it('refuses ids that are not ids, and too many of them', async () => {
    const { agent } = await loginUser(fx.t);
    expect((await agent.get('/api/lists/offline/details')).status).toBe(400);
    expect((await agent.get('/api/lists/offline/details?ids=x')).status).toBe(400);
    const many = (n: number) => Array.from({ length: n }, () => crypto.randomUUID()).join(',');
    expect((await agent.get(`/api/lists/offline/details?ids=${many(20)}`)).status).toBe(200);
    expect((await agent.get(`/api/lists/offline/details?ids=${many(21)}`)).status).toBe(400);
    expect((await agent.get('/api/lists/offline')).headers.get('cache-control')).toBe('no-store');
  });

  it('keeps the version when somebody else visits, rates, links or shares', async () => {
    const { owner, members, id } = await listOf(fx.t, 1);
    const other = members[0]!;
    const mine = await createPlace(owner.agent, pizzeria, { name: 'Fermo' });
    await addOwn(owner.agent, id, [mine.id]);
    const rowId = (await rowsOf(owner, id))[0]!.id;
    const first = await versionOf(owner, id);
    expect(await versionOf(owner, id)).toBe(first);
    expect((await details(owner, [id])).items[0]!.version).toBe(first);

    const theirs = await createPlace(other.agent, pizzeria, { name: 'Fermo' });
    const same = async () => expect(await versionOf(owner, id)).toBe(first);
    fx.t.clock.advance(1000);
    await addOwn(other.agent, id, [theirs.id]);
    await same();
    await addVisit(other.agent, theirs.id, { rating: 5 });
    await same();
    await other.agent.put(`/api/lists/${id}/sharing`, { shareOpinions: true });
    await same();
    await other.agent.post(`/api/lists/${id}/seen`);
    await same();
    await other.agent.del(`/api/places/${theirs.id}`);
    await same();
    await other.agent.del(`/api/lists/${id}/places/${rowId}/link`);
    await same();
    // Nor when the caller visits: that travels with their own places.
    await addVisit(owner.agent, mine.id, { rating: 3 });
    await same();
  });

  it('changes the version with the name, the people, the places and the links of the caller', async () => {
    const { owner, members, id } = await listOf(fx.t, 1);
    let last = await versionOf(owner, id);
    const changed = async (what: string) => {
      const next = await versionOf(owner, id);
      expect(next, what).not.toBe(last);
      last = next;
    };
    fx.t.clock.advance(1000);
    await owner.agent.patch(`/api/lists/${id}`, { name: 'Nuovo nome' });
    await changed('name');
    const third = await loginUser(fx.t);
    await joinList(owner.agent, id, third.agent);
    await changed('somebody joins');
    await third.agent.post(`/api/lists/${id}/leave`);
    await changed('and leaves');
    const added = await members[0]!.agent.post<ListPlaceDetail>(`/api/lists/${id}/places`, {
      name: 'Aggiunto',
      categoryId: pizzeria,
    });
    await changed('a place');
    await members[0]!.agent.put(`/api/lists/${id}/places/${added.body.id}`, {
      name: 'Corretto',
      categoryId: pizzeria,
    });
    await changed('an edit');
    const mine = await createPlace(owner.agent, pizzeria, { name: 'Il mio' });
    await owner.agent.put(`/api/lists/${id}/places/${added.body.id}/link`, { placeId: mine.id });
    await changed('a link of mine');
    await owner.agent.del(`/api/places/${mine.id}`);
    await changed('my place in the trash');
    expect((await copyOf(owner, id)).places[0]!.myPlaceId).toBeNull();
    await owner.agent.put(`/api/lists/${id}/sharing`, { shareOpinions: true });
    await changed('my switch');
    await members[0]!.agent.del(`/api/lists/${id}/places/${added.body.id}`);
    await changed('a place removed');
    expect((await copyOf(owner, id)).places).toEqual([]);
  });

  it('with only the caller’s opinions, answers without the server as the server does', async () => {
    const { owner, members, id } = await listOf(fx.t, 1);
    const visited = await createPlace(owner.agent, pizzeria, {
      name: 'Visitato',
      city: 'Bari',
      status: 'visited',
      rating: 4.5,
      review: 'Buono',
      visitedOn: '2026-02-01',
    });
    await addVisit(owner.agent, visited.id, { rating: 3, visitedOn: null });
    await owner.agent.upload(`/api/visits/${visited.visits[0]!.id}/photos`, await makeImage('jpeg'));
    const toVisit = await createPlace(owner.agent, pizzeria, { name: 'Da provare' });
    await addOwn(owner.agent, id, [visited.id, toVisit.id]);
    fx.t.clock.advance(1000);
    await members[0]!.agent.post(`/api/lists/${id}/places`, { name: 'Da Gino', city: 'Bari', categoryId: pizzeria });
    // One of mine with the same name and city, not linked: suggested.
    await createPlace(owner.agent, pizzeria, { name: 'da gino', city: 'Bari' });
    await createList(owner.agent, 'Altra');

    const places: PlaceDto[] = await myPlaces(owner);
    const found = (await index(owner)).items.map((i) => i.id);
    const copies: OfflineList[] = (await details(owner, found)).items.map((i) => i.list);

    const serverIndex: ListsResponse = await getIndex(owner.agent);
    const noPhotos = <T>(value: T) =>
      JSON.parse(JSON.stringify(value).replace(/\/api\/lists\/[^/]+\/photos\//g, '/api/photos/')) as T;
    expect(listsIndexFromCopy(copies, places, owner.id)).toEqual({
      lists: serverIndex.lists.map((l) => ({ ...l, newCount: 0 })),
      invites: [],
    });
    const copy = copies.find((l) => l.id === id)!;
    const server = await getPlaces(owner.agent, id);
    expect(listPlacesFromCopy(copy, places, owner.id)).toEqual({
      ...server,
      items: server.items.map((p) => ({ ...p, isNew: false })),
    });
    expect(server.items.map((p) => p.tried)).toContain(true);
    for (const row of server.items) {
      const detail = await getRow(owner.agent, id, row.id);
      expect(listPlaceFromCopy(copy, row.id, places, owner.id)).toEqual(noPhotos({ ...detail, isNew: false }));
    }
  });
});
