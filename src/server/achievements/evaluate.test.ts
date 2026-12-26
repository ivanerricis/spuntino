import { describe, expect, it } from 'vitest';
import { ACHIEVEMENT_CODES } from '@shared/achievements';
import { achievementStats, evaluateAchievements, type AchievementFacts } from './evaluate';

const day = (n: number) => new Date(Date.UTC(2026, 0, n));
const COMMON = {
  pizzeria: 'pizza',
  gelateria: 'gelato',
  pasticceria: 'dolci',
  paninoteca: 'panini',
  'street-food': 'strada',
  'cucina-etnica': 'etnica',
};
const none: AchievementFacts = { places: [], visits: [], photos: [], categoryIds: COMMON };

const visit = (
  placeId: string,
  createdAt: Date,
  over: Partial<AchievementFacts['visits'][number]> = {},
): AchievementFacts['visits'][number] => ({
  placeId,
  rating: 6,
  reviewed: false,
  visitedOn: createdAt.toISOString().slice(0, 10),
  spentCents: null,
  currency: null,
  createdAt,
  ...over,
});

/** n places visited once each, place i on day i; the options change place i. */
function visited(n: number, over: (i: number) => { categoryId?: string; city?: string | null } = () => ({})) {
  const places = Array.from({ length: n }, (_, k) => ({
    id: `p${k + 1}`,
    categoryId: 'bar',
    city: null as string | null,
    createdAt: day(k + 1),
    ...over(k + 1),
  }));
  const visits = places.map((p) => visit(p.id, p.createdAt));
  return { ...none, places, visits };
}

describe('evaluateAchievements', () => {
  it('starts from zero, with every badge still to take', () => {
    const p = evaluateAchievements(none);
    expect(Object.keys(p)).toEqual(ACHIEVEMENT_CODES);
    expect(Object.values(p)).toEqual(ACHIEVEMENT_CODES.map(() => ({ current: 0, reachedAt: null })));
  });

  it('a badge is reached on the day of the record that completes it, and stops at its target', () => {
    const p = evaluateAchievements(visited(12));
    expect(p.first_place).toEqual({ current: 1, reachedAt: day(1) });
    expect(p.first_visit).toEqual({ current: 1, reachedAt: day(1) });
    expect(p.visited_10).toEqual({ current: 10, reachedAt: day(10) });
    expect(p.visited_50).toEqual({ current: 12, reachedAt: null });
  });

  it('counts different categories and cities, whatever the case and the accents of the city', () => {
    const cities = ['Forlì', 'forli', 'Roma', 'Bari', 'Lecce', 'Pisa'];
    const p = evaluateAchievements(visited(6, (i) => ({ categoryId: `c${Math.min(i, 4)}`, city: cities[i - 1]! })));
    expect(p.categories_5).toEqual({ current: 4, reachedAt: null });
    expect(p.cities_5).toEqual({ current: 5, reachedAt: day(6) });
  });

  it('pizzerias: different places of that category; without the category the badge is not offered', () => {
    const facts = visited(10, () => ({ categoryId: 'pizza' }));
    expect(evaluateAchievements(facts).pizzerias_10).toEqual({ current: 10, reachedAt: day(10) });
    expect(evaluateAchievements({ ...facts, categoryIds: { ...COMMON, pizzeria: undefined } })).not.toHaveProperty(
      'pizzerias_10',
    );
  });

  it('a regular: five visits to one place, the place that got there first', () => {
    const facts = visited(2);
    const again = (placeId: string, from: number, times: number) =>
      Array.from({ length: times }, (_, k) => visit(placeId, day(from + k)));
    expect(evaluateAchievements({ ...facts, visits: again('p1', 3, 3) }).regular_5!.current).toBe(3);
    const both = { ...facts, visits: [...again('p1', 10, 9), ...again('p2', 3, 5)] };
    expect(evaluateAchievements(both).regular_5).toEqual({ current: 5, reachedAt: day(7) });
  });

  it('top rating, reviews and photos', () => {
    const facts = visited(10);
    facts.visits = facts.visits.map((v, k) => ({ ...v, reviewed: true, rating: k === 3 ? 10 : 9 }));
    const p = evaluateAchievements({
      ...facts,
      photos: Array.from({ length: 25 }, (_, k) => ({ createdAt: day(k + 1) })),
    });
    expect([p.top_rating!.reachedAt, p.reviews_10!.reachedAt, p.photos_25!.reachedAt]).toEqual([
      day(4),
      day(10),
      day(25),
    ]);
  });

  it('street food: sandwich shops and street food together, as long as one of the two is there', () => {
    const facts = visited(5, (i) => ({ categoryId: i < 3 ? 'panini' : 'strada' }));
    expect(evaluateAchievements(facts).street_food_5).toEqual({ current: 5, reachedAt: day(5) });
    const only = evaluateAchievements({ ...facts, categoryIds: { 'street-food': 'strada' } });
    expect(only.street_food_5).toEqual({ current: 3, reachedAt: null });
    expect(only).not.toHaveProperty('gelaterie_5');
  });

  it('ratings and spending: a harsh rating, a bargain in euros, the amounts written down', () => {
    const facts = visited(1);
    const one = (over: Parameters<typeof visit>[2]) =>
      evaluateAchievements({ ...facts, visits: [visit('p1', day(2), over)] });
    expect(one({ rating: 2 }).harsh_rating!.current).toBe(1);
    expect(one({ rating: 3 }).harsh_rating!.current).toBe(0);
    const cheap = { rating: 10, spentCents: 999, currency: 'EUR' };
    expect(one(cheap).bargain!.reachedAt).toEqual(day(2));
    for (const no of [{ spentCents: 1000 }, { spentCents: null }, { rating: 9 }, { currency: 'USD' }]) {
      expect(one({ ...cheap, ...no }).bargain!.current).toBe(0);
    }
    expect(one(cheap).spent_10!.current).toBe(1);
  });

  it('patience: the first visit at least six months after saving the place', () => {
    const facts = visited(1);
    const on = (...dates: Date[]) =>
      evaluateAchievements({ ...facts, visits: dates.map((d) => visit('p1', d)) }).patience_6_months!;
    const later = new Date(Date.UTC(2026, 6, 1));
    expect(on(later)).toEqual({ current: 1, reachedAt: later });
    expect(on(new Date(Date.UTC(2026, 5, 30))).current).toBe(0);
    expect(on(day(3), later).current).toBe(0);
  });

  it('long list: only the places never visited', () => {
    const facts = visited(22);
    const p = evaluateAchievements({ ...facts, visits: facts.visits.slice(0, 2) });
    expect(p.wishlist_20).toEqual({ current: 20, reachedAt: day(22) });
    expect(evaluateAchievements(facts).wishlist_20!.current).toBe(0);
  });

  it('months in a row: the longest run, across the year, without the visits whose day is not known', () => {
    const facts = visited(1);
    const on = (...days: (string | null)[]) =>
      evaluateAchievements({ ...facts, visits: days.map((visitedOn, k) => visit('p1', day(k + 1), { visitedOn })) });
    const run = on('2025-12-31', '2026-01-02', '2025-11-05', '2026-01-20', '2026-04-01');
    expect(run.months_3).toEqual({ current: 3, reachedAt: day(3) });
    expect(run.months_12).toEqual({ current: 3, reachedAt: null });
    expect(on('2026-01-02', null, '2026-03-02').months_3).toEqual({ current: 1, reachedAt: null });
    const year = Array.from({ length: 13 }, (_, m) => new Date(Date.UTC(2025, m, 9)).toISOString().slice(0, 10));
    expect(on(...year).months_12).toEqual({ current: 12, reachedAt: day(12) });
  });

  it('new places of a month: each place counts in the month of its first visit', () => {
    const facts = visited(6);
    expect(evaluateAchievements(facts).new_places_month_5).toEqual({ current: 5, reachedAt: day(5) });
    const known = ['p1', 'p2'].map((id) => visit(id, day(20), { visitedOn: '2025-03-01' }));
    const p = evaluateAchievements({ ...facts, visits: [...facts.visits, ...known] });
    expect(p.new_places_month_5).toEqual({ current: 4, reachedAt: null });
  });
});

describe('achievementStats', () => {
  it('has no average and no favourite without visits', () => {
    expect(achievementStats(none)).toEqual({
      visitedPlaces: 0,
      visits: 0,
      averageRating: null,
      favouriteCategoryId: null,
    });
  });

  it('averages the visits and prefers the category visited most, then the better rated', () => {
    const facts = visited(3, (i) => ({ categoryId: i === 1 ? 'a' : 'b' }));
    facts.visits = [
      visit('p1', day(1), { rating: 10 }),
      visit('p1', day(2), { rating: 9 }),
      visit('p2', day(3), { rating: 4 }),
      visit('p3', day(4), { rating: 5 }),
    ];
    expect(achievementStats(facts)).toEqual({
      visitedPlaces: 3,
      visits: 4,
      averageRating: 3.5,
      favouriteCategoryId: 'a',
    });
  });
});
