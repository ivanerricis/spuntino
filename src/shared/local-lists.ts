import type {
  ListDetail,
  ListPlaceDetail,
  ListPlaceDto,
  ListPlacesResponse,
  ListsResponse,
  ListSummary,
} from './lists';
import type { OfflineList, OfflineListPlace } from './offline';
import type { PlaceDto } from './places';
import { normalizeForSearch } from './text';

/**
 * What the app shows of the shared lists without a connection: the lists of the copy joined with the user's own
 * places, so the only opinions are theirs. Same answers as src/server/lists (compared in
 * tests/integration/list-copy.test.ts).
 */

/** The caller's place for a row, if the copy has it: one moved to the trash meanwhile is as if not linked. */
const mineFor = (row: OfflineListPlace, places: ReadonlyMap<string, PlaceDto>) =>
  row.myPlaceId ? places.get(row.myPlaceId) : undefined;

const byPlaceId = (places: readonly PlaceDto[]) => new Map(places.map((p) => [p.id, p]));

function placeOf(row: OfflineListPlace, mine: PlaceDto | undefined, userId: string): ListPlaceDto {
  const tried = Boolean(mine?.visitCount);
  return {
    ...row,
    myPlaceId: mine?.id ?? null,
    isNew: false,
    tried,
    opinions: tried ? [{ userId, rating: mine!.rating!, visitCount: mine!.visitCount }] : [],
  };
}

export function listPlacesFromCopy(list: OfflineList, places: readonly PlaceDto[], userId: string): ListPlacesResponse {
  const own = byPlaceId(places);
  const items = list.places.map((row) => placeOf(row, mineFor(row, own), userId));
  const tried = items.filter((p) => p.tried).length;
  return { items, counts: { tried, toTry: items.length - tried } };
}

export function listsIndexFromCopy(
  lists: readonly OfflineList[],
  places: readonly PlaceDto[],
  userId: string,
): ListsResponse {
  return {
    lists: [...lists]
      .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
      .map((list): ListSummary => ({
        id: list.id,
        name: list.name,
        isOwner: list.isOwner,
        members: list.members,
        placeCount: list.places.length,
        triedCount: listPlacesFromCopy(list, places, userId).counts.tried,
        // Invites and news are of the moment: without a connection there are none.
        newCount: 0,
      })),
    invites: [],
  };
}

export function listDetailFromCopy(list: OfflineList): ListDetail {
  return {
    id: list.id,
    name: list.name,
    isOwner: list.isOwner,
    members: list.members,
    shareOpinions: list.shareOpinions,
    placeCount: list.places.length,
    invites: list.isOwner ? [] : null,
    linkExpiresAt: null,
  };
}

const sameKey = (p: { name: string; city: string | null }) =>
  JSON.stringify([normalizeForSearch(p.name), normalizeForSearch(p.city ?? '')]);

export function listPlaceFromCopy(
  list: OfflineList,
  rowId: string,
  places: readonly PlaceDto[],
  userId: string,
): ListPlaceDetail | undefined {
  const row = list.places.find((p) => p.id === rowId);
  if (!row) return undefined;
  const mine = mineFor(row, byPlaceId(places));
  const { opinions: _, ...base } = placeOf(row, mine, userId);
  const me = list.members.find((m) => m.userId === userId);
  const linked = new Set(list.places.map((p) => p.myPlaceId));
  const same = mine
    ? undefined
    : places
        .filter((p) => !linked.has(p.id) && sameKey(p) === sameKey(row))
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))[0];
  return {
    ...base,
    opinions:
      mine?.visitCount && me
        ? [
            {
              person: { userId: me.userId, name: me.name, avatar: me.avatar },
              rating: mine.rating!,
              // Field by field: a visit also has what was spent and its receipt, which no list shows.
              visits: mine.visits.map((v) => ({
                id: v.id,
                visitedOn: v.visitedOn,
                rating: v.rating,
                review: v.review,
                photos: v.photos,
              })),
            },
          ]
        : [],
    suggestion: same ? { placeId: same.id, name: same.name, city: same.city } : null,
  };
}

/**
 * Only the user's own opinions, out of an answer the server gave while there was a connection: without one the others
 * go from the screen at once.
 */
export function onlyMine(places: readonly ListPlaceDto[], userId: string): ListPlaceDto[] {
  return places.map((p) => {
    const opinions = p.opinions.filter((o) => o.userId === userId);
    return { ...p, opinions, tried: opinions.length > 0, isNew: false };
  });
}

export function onlyMyOpinions(place: ListPlaceDetail, userId: string): ListPlaceDetail {
  const opinions = place.opinions
    .filter((o) => o.person.userId === userId)
    .map((o) => ({
      ...o,
      visits: o.visits.map((v) => ({
        ...v,
        // Their own photos are also under /api/photos, where the copy on the device answers.
        photos: v.photos.map((p) => ({
          ...p,
          url: p.url.replace(/^\/api\/lists\/[^/]+\/photos\//, '/api/photos/'),
          thumbUrl: p.thumbUrl.replace(/^\/api\/lists\/[^/]+\/photos\//, '/api/photos/'),
        })),
      })),
    }));
  return { ...place, opinions, tried: opinions.length > 0, isNew: false };
}
