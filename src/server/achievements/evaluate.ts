import {
  ACHIEVEMENT_CODES,
  ACHIEVEMENT_TARGETS,
  type AchievementCode,
  type AchievementStats,
} from '@shared/achievements';
import { RATING_MAX, fromHalves, toHalves } from '@shared/visits';
import { normalizeForSearch } from '../text';

/** What the badges are computed from: the user's places that are not in the trash, their visits and photos. */
export interface AchievementFacts {
  places: { id: string; categoryId: string; city: string | null; createdAt: Date }[];
  visits: { placeId: string; rating: number; reviewed: boolean; createdAt: Date }[];
  photos: { createdAt: Date }[];
  /** The common "Pizzeria" category; null when this server no longer has it. */
  pizzeriaId: string | null;
}

export interface Progress {
  current: number;
  /** When the target was reached; null if it is not. */
  reachedAt: Date | null;
}

type Dated = { createdAt: Date };
const byDate = (a: Date, b: Date) => a.getTime() - b.getTime();

/** The day each distinct key first appears, in order. */
function firsts<T extends Dated>(items: readonly T[], keyOf: (item: T) => string | null): Date[] {
  const seen = new Map<string, Date>();
  for (const item of items) {
    const key = keyOf(item);
    if (!key) continue;
    const known = seen.get(key);
    if (!known || item.createdAt < known) seen.set(key, item.createdAt);
  }
  return [...seen.values()].sort(byDate);
}

/** Progress of every badge. A badge that cannot be taken on this server (no "Pizzeria" category) is left out. */
export function evaluateAchievements(facts: AchievementFacts): Partial<Record<AchievementCode, Progress>> {
  const placeById = new Map(facts.places.map((p) => [p.id, p]));
  const visits = facts.visits.filter((v) => placeById.has(v.placeId));
  const visitedPlaces = firsts(visits, (v) => v.placeId);
  const dates = (items: readonly Dated[]) => items.map((i) => i.createdAt).sort(byDate);

  const timesPerPlace = new Map<string, Date[]>();
  for (const v of visits) timesPerPlace.set(v.placeId, [...(timesPerPlace.get(v.placeId) ?? []), v.createdAt]);
  const regularTarget = ACHIEVEMENT_TARGETS.regular_5;
  // The place that got there first; until then, the one with most visits.
  const regular = [...timesPerPlace.values()]
    .map((d) => d.sort(byDate))
    .sort(
      (a, b) =>
        (a[regularTarget - 1]?.getTime() ?? Infinity) - (b[regularTarget - 1]?.getTime() ?? Infinity) ||
        b.length - a.length,
    );

  const reached: Record<AchievementCode, Date[] | null> = {
    first_place: dates(facts.places),
    first_visit: visitedPlaces,
    visited_10: visitedPlaces,
    visited_50: visitedPlaces,
    visited_100: visitedPlaces,
    categories_5: firsts(visits, (v) => placeById.get(v.placeId)!.categoryId),
    cities_5: firsts(visits, (v) => normalizeForSearch(placeById.get(v.placeId)!.city ?? '')),
    pizzerias_10: facts.pizzeriaId
      ? firsts(visits, (v) => (placeById.get(v.placeId)!.categoryId === facts.pizzeriaId ? v.placeId : null))
      : null,
    regular_5: regular[0] ?? [],
    top_rating: dates(visits.filter((v) => v.rating === toHalves(RATING_MAX))),
    reviews_10: dates(visits.filter((v) => v.reviewed)),
    photos_25: dates(facts.photos),
  };

  const out: Partial<Record<AchievementCode, Progress>> = {};
  for (const code of ACHIEVEMENT_CODES) {
    const when = reached[code];
    if (!when) continue;
    const target = ACHIEVEMENT_TARGETS[code];
    out[code] = { current: Math.min(when.length, target), reachedAt: when[target - 1] ?? null };
  }
  return out;
}

export function achievementStats(facts: AchievementFacts): AchievementStats {
  const categoryOf = new Map(facts.places.map((p) => [p.id, p.categoryId]));
  const visits = facts.visits.filter((v) => categoryOf.has(v.placeId));
  const perCategory = new Map<string, { visits: number; ratings: number }>();
  for (const v of visits) {
    const id = categoryOf.get(v.placeId)!;
    const c = perCategory.get(id) ?? { visits: 0, ratings: 0 };
    perCategory.set(id, { visits: c.visits + 1, ratings: c.ratings + v.rating });
  }
  // Most visits, then the better rated; the id only keeps the answer stable.
  const [favourite] = [...perCategory].sort(
    ([aId, a], [bId, b]) => b.visits - a.visits || b.ratings - a.ratings || (aId < bId ? -1 : 1),
  );
  const sum = visits.reduce((n, v) => n + v.rating, 0);
  return {
    visitedPlaces: new Set(visits.map((v) => v.placeId)).size,
    visits: visits.length,
    averageRating: visits.length ? Math.round(fromHalves(sum / visits.length) * 10) / 10 : null,
    favouriteCategoryId: favourite?.[0] ?? null,
  };
}
