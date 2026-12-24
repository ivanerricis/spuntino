import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AchievementsCheckResponse, AchievementsResponse } from '@shared/achievements';
import { categories, userAchievements } from '../../src/server/db/schema';
import { DAY } from './helpers/auth';
import { addVisit, createPlace, loginUser, seededSub, setupApi, type ApiFixture } from './helpers/api';
import { testDatabaseUrl } from './helpers/db';

type Agent = Awaited<ReturnType<typeof loginUser>>['agent'];

describe.skipIf(!testDatabaseUrl)('achievements', { timeout: 60_000 }, () => {
  let fx: ApiFixture;
  let pizzeria: string;
  beforeAll(async () => {
    fx = await setupApi();
    pizzeria = await seededSub(fx.t, 'pizzeria');
  }, 60_000);
  afterAll(async () => fx?.close());

  const read = async (agent: Agent) => (await agent.get<AchievementsResponse>('/api/achievements')).body;
  const badge = async (agent: Agent, code: string) => (await read(agent)).badges.find((b) => b.code === code);
  const check = async (agent: Agent, announce: boolean) =>
    (await agent.post<AchievementsCheckResponse>('/api/achievements/check', { announce })).body.unlocked.sort();
  const rows = () => fx.t.db.select().from(userAchievements);

  it('requires a session', async () => {
    expect((await fx.t.agent().get('/api/achievements')).status).toBe(401);
    expect((await fx.t.agent().post('/api/achievements/check', { announce: true })).status).toBe(401);
  });

  it('reading shows what is reached without storing it; the first check stores it in silence, with its day', async () => {
    const { agent } = await loginUser(fx.t);
    const place = await createPlace(agent, pizzeria);
    await addVisit(agent, place.id);
    const before = (await rows()).length;
    const reached = (await badge(agent, 'first_visit'))!;
    expect(reached).toMatchObject({ current: 1, target: 1, unlockedAt: expect.any(String) });
    expect(await rows()).toHaveLength(before);

    fx.t.clock.advance(3 * DAY);
    expect(await check(agent, false)).toEqual([]);
    expect((await rows()).length).toBeGreaterThan(before);
    expect((await badge(agent, 'first_visit'))!.unlockedAt).toBe(reached.unlockedAt);
  });

  it('announces a badge once, also with two checks at the same moment, and keeps users apart', async () => {
    const { agent } = await loginUser(fx.t);
    const { agent: other } = await loginUser(fx.t);
    expect(await check(agent, false)).toEqual([]);
    const place = await createPlace(agent, pizzeria);
    await addVisit(agent, place.id, { rating: 4 });
    const both = await Promise.all([check(agent, true), check(agent, true)]);
    expect(both.flat().sort()).toEqual(['first_place', 'first_visit']);
    expect(await check(agent, true)).toEqual([]);
    expect(await check(other, true)).toEqual([]);
    expect((await read(other)).stats).toEqual({
      visitedPlaces: 0,
      visits: 0,
      averageRating: null,
      favouriteCategoryId: null,
    });
    expect((await read(agent)).stats).toEqual({
      visitedPlaces: 1,
      visits: 1,
      averageRating: 4,
      favouriteCategoryId: pizzeria,
    });
  });

  it('a badge stays when its places are deleted, the numbers do not; the export has it', async () => {
    const { agent } = await loginUser(fx.t);
    const place = await createPlace(agent, pizzeria);
    await addVisit(agent, place.id);
    await check(agent, true);
    await agent.del(`/api/places/${place.id}`);
    expect(await badge(agent, 'first_visit')).toMatchObject({ current: 1, unlockedAt: expect.any(String) });
    expect(await badge(agent, 'visited_10')).toMatchObject({ current: 0, unlockedAt: null });
    expect((await read(agent)).stats.visits).toBe(0);
    const exported = (await agent.get<{ achievements: { code: string }[] }>('/api/profile/export')).body;
    expect(exported.achievements.map((a) => a.code).sort()).toEqual(['first_place', 'first_visit']);
  });

  it('without the "Pizzeria" category its badge is not offered', async () => {
    const { agent } = await loginUser(fx.t);
    expect(await badge(agent, 'pizzerias_10')).toMatchObject({ current: 0 });
    await fx.t.db.update(categories).set({ slug: 'pizzeria-tolta' }).where(eq(categories.id, pizzeria));
    try {
      expect(await badge(agent, 'pizzerias_10')).toBeUndefined();
    } finally {
      await fx.t.db.update(categories).set({ slug: 'pizzeria' }).where(eq(categories.id, pizzeria));
    }
  });
});
