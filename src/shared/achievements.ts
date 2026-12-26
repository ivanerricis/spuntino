/** Achievements: badges computed from the user's own places and visits, plus a few numbers about them. */
import { z } from 'zod';

/** Every badge and how much it takes. The order is the one of the page. Codes are stored: never rename one. */
export const ACHIEVEMENT_TARGETS = {
  first_place: 1,
  first_visit: 1,
  visited_10: 10,
  visited_50: 50,
  visited_100: 100,
  categories_5: 5,
  cities_5: 5,
  pizzerias_10: 10,
  regular_5: 5,
  top_rating: 1,
  reviews_10: 10,
  photos_25: 25,
  gelaterie_5: 5,
  pasticcerie_5: 5,
  street_food_5: 5,
  ethnic_5: 5,
  harsh_rating: 1,
  bargain: 1,
  patience_6_months: 1,
  wishlist_20: 20,
  months_3: 3,
  months_12: 12,
  new_places_month_5: 5,
  spent_10: 10,
  visited_250: 250,
  categories_10: 10,
  cities_15: 15,
  reviews_50: 50,
} as const;
export type AchievementCode = keyof typeof ACHIEVEMENT_TARGETS;
export const ACHIEVEMENT_CODES = Object.keys(ACHIEVEMENT_TARGETS) as AchievementCode[];

export interface AchievementDto {
  code: AchievementCode;
  target: number;
  /** Where the user is now; never more than the target. */
  current: number;
  /** When it was reached (ISO), null while it is still to take. Once taken it stays, even if places are deleted. */
  unlockedAt: string | null;
}

export interface AchievementStats {
  visitedPlaces: number;
  visits: number;
  /** Mean of the ratings of all visits, one decimal (0.5-5); null without visits. */
  averageRating: number | null;
  /** The subcategory with most visits. */
  favouriteCategoryId: string | null;
}

export interface AchievementsResponse {
  stats: AchievementStats;
  badges: AchievementDto[];
}

/** announce: false for the first check of a session, which only takes note of what was already reached. */
export const achievementsCheckRequest = z.object({ announce: z.boolean() });
export interface AchievementsCheckResponse {
  /** Badges to tell the user about: each one is announced once, by one device. */
  unlocked: AchievementCode[];
}
