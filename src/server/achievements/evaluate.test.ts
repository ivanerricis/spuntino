import { describe, expect, it } from 'vitest';
import { ACHIEVEMENT_CODES } from '@shared/achievements';
import { achievementStats, evaluateAchievements, type AchievementFacts } from './evaluate';

const day = (n: number) => new Date(Date.UTC(2026, 0, n));
const none: AchievementFacts = { places: [], visits: [], photos: [], pizzeriaId: 'pizza' };

/** n places visited once each, place i on day i; the options change place i. */
function visited(n: number, over: (i: number) => { categoryId?: string; city?: string | null } = () => ({})) {
  const places = Array.from({ length: n }, (_, k) => ({
    id: `p${k + 1}`,
    categoryId: 'bar',
    city: null as string | null,
    createdAt: day(k + 1),
    ...over(k + 1),
  }));
  const visits = places.map((p) => ({ placeId: p.id, rating: 6, reviewed: false, createdAt: p.createdAt }));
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
    expect(evaluateAchievements({ ...facts, pizzeriaId: null })).not.toHaveProperty('pizzerias_10');
  });

  it('a regular: five visits to one place, the place that got there first', () => {
    const facts = visited(2);
    const again = (placeId: string, from: number, times: number) =>
      Array.from({ length: times }, (_, k) => ({ placeId, rating: 6, reviewed: false, createdAt: day(from + k) }));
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
      { placeId: 'p1', rating: 10, reviewed: false, createdAt: day(1) },
      { placeId: 'p1', rating: 9, reviewed: false, createdAt: day(2) },
      { placeId: 'p2', rating: 4, reviewed: false, createdAt: day(3) },
      { placeId: 'p3', rating: 5, reviewed: false, createdAt: day(4) },
    ];
    expect(achievementStats(facts)).toEqual({
      visitedPlaces: 3,
      visits: 4,
      averageRating: 3.5,
      favouriteCategoryId: 'a',
    });
  });
});
