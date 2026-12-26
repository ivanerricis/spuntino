import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import {
  ACHIEVEMENT_CODES,
  ACHIEVEMENT_TARGETS,
  achievementsCheckRequest,
  type AchievementCode,
  type AchievementsCheckResponse,
  type AchievementsResponse,
} from '@shared/achievements';
import type { AuthDeps } from '../auth/context';
import { requireAuth, requireCan } from '../authz/middleware';
import type { Database } from '../db/client';
import { categories, placePhotos, placeVisits, places, userAchievements } from '../db/schema';
import type { AppEnv } from '../http/env';
import { parseBody } from '../http/validate';
import { achievementStats, BADGE_CATEGORIES, evaluateAchievements, type AchievementFacts } from './evaluate';

async function factsOf(db: Database, userId: string): Promise<AchievementFacts> {
  const mine = and(eq(places.userId, userId), isNull(places.deletedAt));
  const [placeRows, visits, photos, common] = await Promise.all([
    db
      .select({ id: places.id, categoryId: places.categoryId, city: places.city, createdAt: places.createdAt })
      .from(places)
      .where(mine),
    db
      .select({
        placeId: placeVisits.placeId,
        rating: placeVisits.rating,
        reviewed: sql<boolean>`${placeVisits.review} is not null`,
        visitedOn: placeVisits.visitedOn,
        spentCents: placeVisits.spentCents,
        currency: placeVisits.currency,
        createdAt: placeVisits.createdAt,
      })
      .from(placeVisits)
      .innerJoin(places, eq(places.id, placeVisits.placeId))
      .where(mine),
    // Only as many as the badge needs.
    db
      .select({ createdAt: placePhotos.createdAt })
      .from(placePhotos)
      .innerJoin(places, eq(places.id, placePhotos.placeId))
      .where(mine)
      .orderBy(placePhotos.createdAt)
      .limit(ACHIEVEMENT_TARGETS.photos_25),
    // Archived too: its places are still there.
    db
      .select({ id: categories.id, slug: categories.slug })
      .from(categories)
      .where(and(inArray(categories.slug, [...BADGE_CATEGORIES]), isNull(categories.ownerId))),
  ]);
  return { places: placeRows, visits, photos, categoryIds: Object.fromEntries(common.map((c) => [c.slug, c.id])) };
}

/** Mounted at /api/achievements. */
export function createAchievementRoutes({ db, now }: AuthDeps) {
  const r = new Hono<AppEnv>();
  r.use('*', requireAuth, requireCan('play.view', now));
  const uid = (c: Context<AppEnv>) => c.get('auth')!.user.id;

  /** Reads only: a badge reached but not stored yet (see /check) is shown as taken all the same. */
  r.get('/', async (c) => {
    const [facts, stored] = await Promise.all([
      factsOf(db, uid(c)),
      db
        .select()
        .from(userAchievements)
        .where(eq(userAchievements.userId, uid(c))),
    ]);
    const progress = evaluateAchievements(facts);
    const taken = new Map(stored.map((s) => [s.code, s.unlockedAt]));
    return c.json<AchievementsResponse>({
      stats: achievementStats(facts),
      badges: ACHIEVEMENT_CODES.flatMap((code) => {
        const p = progress[code];
        const at = taken.get(code) ?? p?.reachedAt ?? null;
        if (!p && !at) return [];
        const target = ACHIEVEMENT_TARGETS[code];
        return [{ code, target, current: at ? target : p!.current, unlockedAt: at?.toISOString() ?? null }];
      }),
    });
  });

  /**
   * Stores the badges reached since the last time. The insert decides who announces a badge: with two devices, or two
   * requests at once, only one gets it back. What was already there when the app opened keeps the day it was reached.
   */
  r.post('/check', async (c) => {
    const { announce } = await parseBody(c, achievementsCheckRequest);
    const userId = uid(c);
    const at = now();
    const progress = evaluateAchievements(await factsOf(db, userId));
    const rows = ACHIEVEMENT_CODES.flatMap((code) => {
      const reachedAt = progress[code]?.reachedAt;
      return reachedAt ? [{ userId, code, unlockedAt: announce ? at : reachedAt }] : [];
    });
    if (!rows.length) return c.json<AchievementsCheckResponse>({ unlocked: [] });
    const added = await db
      .insert(userAchievements)
      .values(rows)
      .onConflictDoNothing()
      .returning({ code: userAchievements.code });
    return c.json<AchievementsCheckResponse>({
      unlocked: announce ? added.map((a) => a.code as AchievementCode) : [],
    });
  });

  return r;
}
