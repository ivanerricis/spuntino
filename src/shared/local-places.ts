import type { CategoryDto } from './categories';
import {
  placeListQuery,
  sameTag,
  type PlaceDto,
  type PlaceListQuery,
  type PlaceListResponse,
  type PlaceSummary,
} from './places';
import { normalizeForSearch, placeSearchText } from './text';

/**
 * The answers of the server about places, worked out from a list of them: what the app shows without a connection.
 * Same filters and same order as src/server/places/routes.ts (compared in tests/integration/offline.test.ts).
 */

export function summaryOfPlace(p: PlaceDto): PlaceSummary {
  return {
    id: p.id,
    name: p.name,
    categoryId: p.categoryId,
    status: p.status,
    rating: p.rating,
    visitCount: p.visitCount,
    city: p.city,
    lastVisitedOn: p.lastVisitedOn,
    // The visits come newest first.
    cover: p.visits.find((v) => v.photos.length)?.photos[0] ?? p.photos[0] ?? null,
    hasCoords: p.coords !== null,
    tags: p.tags,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
  };
}

type Order = (a: PlaceDto, b: PlaceDto) => number;

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const byId: Order = (a, b) => byText(a.id, b.id);
const byName: Order = (a, b) => normalizeForSearch(a.name).localeCompare(normalizeForSearch(b.name));
const byUpdate: Order = (a, b) => byText(b.updatedAt, a.updatedAt);
const byRating: Order = (a, b) => (b.rating ?? -1) - (a.rating ?? -1);
const byLastVisit: Order = (a, b) => byText(b.lastVisitedOn ?? '', a.lastVisitedOn ?? '');
const byVisits: Order = (a, b) => b.visitCount - a.visitCount;

const chain =
  (...orders: Order[]): Order =>
  (a, b) => {
    for (const order of orders) {
      const d = order(a, b);
      if (d) return d;
    }
    return 0;
  };

const mostVisited = chain(byVisits, byRating, byLastVisit, byId);

/** Haversine without the constant factors: only the order matters. Places without a position come last. */
function byDistanceFrom(lat: number, lng: number): Order {
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const distance = ({ coords }: PlaceDto) =>
    coords
      ? Math.sin(rad(coords.lat - lat) / 2) ** 2 +
        Math.cos(rad(lat)) * Math.cos(rad(coords.lat)) * Math.sin(rad(coords.lng - lng) / 2) ** 2
      : 10;
  return (a, b) => distance(a) - distance(b);
}

export function listPlaces(
  places: readonly PlaceDto[],
  categories: readonly Pick<CategoryDto, 'id' | 'parentId'>[],
  input: PlaceListQuery,
): PlaceListResponse {
  const q = placeListQuery.parse(input);
  const needle = q.q ? normalizeForSearch(q.q) : '';
  // A macro-category matches every subcategory under it.
  const inCategory = new Set(
    categories.filter((c) => c.id === q.categoryId || c.parentId === q.categoryId).map((c) => c.id),
  );
  const found = places.filter(
    (p) =>
      (!q.status || p.status === q.status) &&
      (!q.minRating || (p.rating ?? 0) >= q.minRating) &&
      (!q.city || p.city?.toLowerCase() === q.city.toLowerCase()) &&
      (q.tags ?? []).every((tag) => p.tags.some((own) => sameTag(own, tag))) &&
      (!q.categoryId || inCategory.has(p.categoryId)) &&
      (!needle || placeSearchText({ ...p, reviews: p.visits.map((v) => v.review) }).includes(needle)),
  );
  const order = {
    recent: chain(byUpdate, byId),
    name: chain(byName, byId),
    rating: chain(byRating, byName, byId),
    visited: chain(byLastVisit, byUpdate, byId),
    visits: mostVisited,
    distance: chain(byDistanceFrom(q.lat ?? 0, q.lng ?? 0), byName, byId),
  }[q.sort];
  const visited = places.filter((p) => p.status === 'visited').length;
  return {
    items: found
      .sort(order)
      .slice(q.offset, q.offset + q.limit)
      .map(summaryOfPlace),
    total: found.length,
    counts: { toVisit: places.length - visited, visited },
  };
}

/** Up to 3 places visited at least twice. */
export const topPlaces = (places: readonly PlaceDto[]): PlaceSummary[] =>
  places
    .filter((p) => p.visitCount >= 2)
    .sort(mostVisited)
    .slice(0, 3)
    .map(summaryOfPlace);

/** Each word once whatever its capitals, in alphabetical order: the cities and the tags of the filters. */
export function distinctWords(words: readonly (string | null)[]): string[] {
  const found = new Map<string, string>();
  for (const word of words) {
    if (!word) continue;
    const key = word.toLowerCase();
    const known = found.get(key);
    if (!known || word.localeCompare(known) < 0) found.set(key, word);
  }
  return [...found].sort(([a], [b]) => a.localeCompare(b)).map(([, word]) => word);
}
