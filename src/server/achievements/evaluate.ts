import {
  ACHIEVEMENT_CODES,
  ACHIEVEMENT_TARGETS,
  type AchievementCode,
  type AchievementStats,
} from '@shared/achievements';
import { RATING_MAX, fromHalves, toHalves } from '@shared/visits';
import { normalizeForSearch } from '@shared/text';

/** What the badges are computed from: the user's places that are not in the trash, their visits and photos. */
export interface AchievementFacts {
  places: { id: string; categoryId: string; city: string | null; createdAt: Date }[];
  visits: {
    placeId: string;
    rating: number;
    reviewed: boolean;
    /** The day of the visit (YYYY-MM-DD); null when the user does not know it. */
    visitedOn: string | null;
    spentCents: number | null;
    currency: string | null;
    createdAt: Date;
  }[];
  photos: { createdAt: Date }[];
  /** Ids of the common categories the badges look at; the ones this server no longer has are missing. */
  categoryIds: Partial<Record<BadgeCategory, string>>;
}

/** Slugs of the common categories with a badge of their own. */
export const BADGE_CATEGORIES = [
  'pizzeria',
  'gelateria',
  'pasticceria',
  'paninoteca',
  'street-food',
  'cucina-etnica',
] as const;
export type BadgeCategory = (typeof BADGE_CATEGORIES)[number];

/** A place "worth the wait" was saved at least this many months before its first visit. */
const PATIENCE_MONTHS = 6;
const BARGAIN_CENTS = 1000;
/** One star out of five. */
const HARSH_RATING = 1;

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

/** YYYY-MM as a number of months, so that consecutive months differ by one. */
const monthOf = (day: string) => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7));

function monthsAfter(date: Date, months: number): Date {
  const d = new Date(date);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d;
}

/**
 * Consecutive months with a visit: the longest run so far, and when a run first got as long as the target. A month
 * counts from the day its first visit was recorded, which can be later than the month itself.
 */
function monthStreak(visits: AchievementFacts['visits'], target: number): Progress {
  const recorded = new Map<number, Date>();
  for (const v of visits) {
    if (!v.visitedOn) continue;
    const month = monthOf(v.visitedOn);
    const known = recorded.get(month);
    if (!known || v.createdAt < known) recorded.set(month, v.createdAt);
  }
  let longest = 0;
  let run: Date[] = [];
  let last: number | undefined;
  let reachedAt: Date | null = null;
  for (const [month, date] of [...recorded].sort(([a], [b]) => a - b)) {
    run = month - 1 === last ? [...run, date] : [date];
    last = month;
    longest = Math.max(longest, run.length);
    if (run.length < target) continue;
    const complete = run.slice(-target).sort(byDate).at(-1)!;
    if (!reachedAt || complete < reachedAt) reachedAt = complete;
  }
  return { current: Math.min(longest, target), reachedAt };
}

/** Of several lists of dates, the one that got to the target first; until then, the longest. */
function best(lists: Iterable<Date[]>, target: number): Date[] {
  const reached = (d: Date[]) => d[target - 1]?.getTime() ?? Infinity;
  const [first] = [...lists]
    .map((d) => [...d].sort(byDate))
    .sort((a, b) => (reached(a) === reached(b) ? b.length - a.length : reached(a) - reached(b)));
  return first ?? [];
}

function groupDates<T extends Dated, K>(items: readonly T[], keyOf: (item: T) => K): Map<K, Date[]> {
  const groups = new Map<K, Date[]>();
  for (const item of items) {
    const key = keyOf(item);
    groups.set(key, [...(groups.get(key) ?? []), item.createdAt]);
  }
  return groups;
}

/** Progress of every badge. A badge that cannot be taken on this server (its category is gone) is left out. */
export function evaluateAchievements(facts: AchievementFacts): Partial<Record<AchievementCode, Progress>> {
  const placeById = new Map(facts.places.map((p) => [p.id, p]));
  const visits = facts.visits.filter((v) => placeById.has(v.placeId));
  const visitedPlaces = firsts(visits, (v) => v.placeId);
  const dates = (items: readonly Dated[]) => items.map((i) => i.createdAt).sort(byDate);

  const visitedCategories = firsts(visits, (v) => placeById.get(v.placeId)!.categoryId);
  const visitedCities = firsts(visits, (v) => normalizeForSearch(placeById.get(v.placeId)!.city ?? ''));
  const reviews = dates(visits.filter((v) => v.reviewed));
  /** Different places visited of some categories; null when none of them is on this server. */
  const visitedOf = (...slugs: BadgeCategory[]): Date[] | null => {
    const ids = new Set(slugs.flatMap((slug) => facts.categoryIds[slug] ?? []));
    if (!ids.size) return null;
    return firsts(visits, (v) => (ids.has(placeById.get(v.placeId)!.categoryId) ? v.placeId : null));
  };

  // First visit of each place: the first recorded, for the wait; the first by day, for the new places of a month.
  const firstRecorded = new Map<string, Date>();
  const firstDay = new Map<string, { month: number; createdAt: Date }>();
  for (const v of visits) {
    const recorded = firstRecorded.get(v.placeId);
    if (!recorded || v.createdAt < recorded) firstRecorded.set(v.placeId, v.createdAt);
    if (!v.visitedOn) continue;
    const month = monthOf(v.visitedOn);
    const known = firstDay.get(v.placeId);
    if (!known || month < known.month || (month === known.month && v.createdAt < known.createdAt)) {
      firstDay.set(v.placeId, { month, createdAt: v.createdAt });
    }
  }

  const reached: Record<Exclude<AchievementCode, 'months_3' | 'months_12'>, Date[] | null> = {
    first_place: dates(facts.places),
    first_visit: visitedPlaces,
    visited_10: visitedPlaces,
    visited_50: visitedPlaces,
    visited_100: visitedPlaces,
    categories_5: visitedCategories,
    cities_5: visitedCities,
    pizzerias_10: visitedOf('pizzeria'),
    regular_5: best(groupDates(visits, (v) => v.placeId).values(), ACHIEVEMENT_TARGETS.regular_5),
    top_rating: dates(visits.filter((v) => v.rating === toHalves(RATING_MAX))),
    reviews_10: reviews,
    photos_25: dates(facts.photos),
    gelaterie_5: visitedOf('gelateria'),
    pasticcerie_5: visitedOf('pasticceria'),
    street_food_5: visitedOf('paninoteca', 'street-food'),
    ethnic_5: visitedOf('cucina-etnica'),
    harsh_rating: dates(visits.filter((v) => v.rating <= toHalves(HARSH_RATING))),
    bargain: dates(
      visits.filter(
        (v) =>
          v.rating === toHalves(RATING_MAX) &&
          v.currency === 'EUR' &&
          v.spentCents !== null &&
          v.spentCents < BARGAIN_CENTS,
      ),
    ),
    patience_6_months: facts.places
      .flatMap((p) => {
        const visit = firstRecorded.get(p.id);
        return visit && visit >= monthsAfter(p.createdAt, PATIENCE_MONTHS) ? [visit] : [];
      })
      .sort(byDate),
    wishlist_20: dates(facts.places.filter((p) => !firstRecorded.has(p.id))),
    new_places_month_5: best(
      groupDates([...firstDay.values()], (f) => f.month).values(),
      ACHIEVEMENT_TARGETS.new_places_month_5,
    ),
    spent_10: dates(visits.filter((v) => v.spentCents !== null)),
    visited_250: visitedPlaces,
    categories_10: visitedCategories,
    cities_15: visitedCities,
    reviews_50: reviews,
  };

  const out: Partial<Record<AchievementCode, Progress>> = {};
  for (const code of ACHIEVEMENT_CODES) {
    if (code === 'months_3' || code === 'months_12') {
      out[code] = monthStreak(visits, ACHIEVEMENT_TARGETS[code]);
      continue;
    }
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
