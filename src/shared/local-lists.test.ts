import { describe, expect, it } from 'vitest';
import type { ListPlaceDetail, ListPlaceDto } from './lists';
import {
  listDetailFromCopy,
  listPlaceFromCopy,
  listPlacesFromCopy,
  listsIndexFromCopy,
  onlyMine,
  onlyMyOpinions,
} from './local-lists';
import type { OfflineList, OfflineListPlace } from './offline';
import type { PlaceDto } from './places';

const initials = { kind: 'initials', illustration: null, photoUrl: null } as const;
const NOW = '2026-01-01T00:00:00.000Z';
const row = (id: string, name: string, myPlaceId: string | null = null): OfflineListPlace => ({
  id,
  name,
  categoryId: 'c1',
  address: null,
  city: 'Bari',
  mapUrl: null,
  phone: null,
  website: null,
  coords: null,
  addedBy: null,
  createdAt: NOW,
  updatedAt: NOW,
  myPlaceId,
});
const list = (places: OfflineListPlace[], over: Partial<OfflineList> = {}): OfflineList => ({
  id: 'l1',
  name: 'Noi due',
  isOwner: true,
  shareOpinions: true,
  members: [
    { userId: 'u1', name: 'Mario', avatar: initials, isOwner: true },
    { userId: 'u2', name: 'Marta', avatar: initials, isOwner: false },
  ],
  places,
  ...over,
});
const photo = {
  id: 'f1',
  width: 1,
  height: 1,
  url: '/api/photos/f1',
  thumbUrl: '/api/photos/f1?size=thumb',
};
const place = (id: string, name: string, over: Partial<PlaceDto> = {}): PlaceDto => ({
  id,
  name,
  categoryId: 'c1',
  status: 'to_visit',
  rating: null,
  visitCount: 0,
  lastVisitedOn: null,
  notes: 'privata',
  address: null,
  city: 'Bari',
  mapUrl: null,
  phone: null,
  website: null,
  coords: null,
  tags: ['mio'],
  photos: [],
  visits: [],
  spending: [],
  createdAt: NOW,
  updatedAt: NOW,
  deletedAt: null,
  ...over,
});
const visited = place('p1', 'Molo', {
  status: 'visited',
  rating: 4.5,
  visitCount: 1,
  visits: [
    {
      id: 'v1',
      placeId: 'p1',
      visitedOn: '2026-02-01',
      rating: 4.5,
      review: 'Buono',
      spent: 30,
      currency: 'EUR',
      photos: [photo],
      receipt: null,
      createdAt: NOW,
      updatedAt: NOW,
    },
  ],
});

describe('the lists without a connection', () => {
  const places = [visited, place('p2', 'Aurora')];
  const copy = list([row('r1', 'Molo', 'p1'), row('r2', 'Aurora', 'p2'), row('r3', 'Sparito', 'gone')]);

  it('has only the opinions of the user, from their own places', () => {
    const res = listPlacesFromCopy(copy, places, 'u1');
    expect(res.counts).toEqual({ tried: 1, toTry: 2 });
    expect(res.items.map((p) => [p.myPlaceId, p.tried, p.isNew])).toEqual([
      ['p1', true, false],
      ['p2', false, false],
      // Not in the copy any more: as if not linked.
      [null, false, false],
    ]);
    expect(res.items[0]!.opinions).toEqual([{ userId: 'u1', rating: 4.5, visitCount: 1 }]);
  });

  it('lists them by name, with no news and no invites', () => {
    const res = listsIndexFromCopy([copy, list([], { id: 'l2', name: 'Altra' })], places, 'u1');
    expect(res.invites).toEqual([]);
    expect(res.lists.map((l) => [l.name, l.placeCount, l.triedCount, l.newCount])).toEqual([
      ['Altra', 0, 0, 0],
      ['Noi due', 3, 1, 0],
    ]);
  });

  it('gives the list without invites or link', () => {
    expect(listDetailFromCopy(copy)).toMatchObject({ placeCount: 3, invites: [], linkExpiresAt: null });
    expect(listDetailFromCopy(list([], { isOwner: false })).invites).toBeNull();
  });

  it('shows my visits of a place, never what I spent', () => {
    const detail = listPlaceFromCopy(copy, 'r1', places, 'u1')!;
    expect(detail.opinions).toHaveLength(1);
    expect(detail.opinions[0]!.visits).toEqual([
      { id: 'v1', visitedOn: '2026-02-01', rating: 4.5, review: 'Buono', photos: [photo] },
    ]);
    expect(JSON.stringify(detail)).not.toMatch(/spent|receipt|privata|"mio"/);
    expect(detail.suggestion).toBeNull();
    expect(listPlaceFromCopy(copy, 'r2', places, 'u1')!.opinions).toEqual([]);
    expect(listPlaceFromCopy(copy, 'nope', places, 'u1')).toBeUndefined();
    // Somebody no longer in the list has no opinion to show.
    expect(listPlaceFromCopy(list(copy.places, { members: [] }), 'r1', places, 'u1')!.opinions).toEqual([]);
  });

  it('suggests an own place with the same name and city, the oldest not linked', () => {
    const own = [
      place('p9', 'cafFè Aurora', { createdAt: '2026-03-01T00:00:00.000Z' }),
      place('p8', 'Caffe Aurora', { createdAt: '2026-02-01T00:00:00.000Z', city: 'BARI' }),
      place('p7', 'Caffe Aurora', { createdAt: '2026-02-01T00:00:00.000Z' }),
    ];
    const rows = list([row('r1', 'Caffè Aurora')]);
    expect(listPlaceFromCopy(rows, 'r1', own, 'u1')!.suggestion).toMatchObject({ placeId: 'p7' });
    expect(listPlaceFromCopy(list([row('r1', 'Altro')]), 'r1', own, 'u1')!.suggestion).toBeNull();
  });

  it('takes the others out of what the server had answered', () => {
    const served: ListPlaceDto[] = [
      {
        ...row('r1', 'Molo', 'p1'),
        isNew: true,
        tried: true,
        opinions: [
          { userId: 'u1', rating: 5, visitCount: 1 },
          { userId: 'u2', rating: 3, visitCount: 1 },
        ],
      },
      { ...row('r2', 'Aurora'), isNew: false, tried: true, opinions: [{ userId: 'u2', rating: 3, visitCount: 1 }] },
    ];
    expect(onlyMine(served, 'u1').map((p) => [p.opinions.length, p.tried, p.isNew])).toEqual([
      [1, true, false],
      [0, false, false],
    ]);

    const listPhoto = { ...photo, url: '/api/lists/l1/photos/f1', thumbUrl: '/api/lists/l1/photos/f1?size=thumb' };
    const opinion = (userId: string) => ({
      person: { userId, name: userId, avatar: initials },
      rating: 4,
      visits: [{ id: userId, visitedOn: null, rating: 4, review: null, photos: [listPhoto] }],
    });
    const detail: ListPlaceDetail = {
      ...row('r1', 'Molo', 'p1'),
      isNew: true,
      tried: true,
      opinions: [opinion('u1'), opinion('u2')],
      suggestion: null,
    };
    const mine = onlyMyOpinions(detail, 'u1');
    expect(mine.opinions.map((o) => o.person.userId)).toEqual(['u1']);
    expect(mine.opinions[0]!.visits[0]!.photos).toEqual([photo]);
    expect(onlyMyOpinions(detail, 'u3')).toMatchObject({ opinions: [], tried: false, isNew: false });
  });
});
