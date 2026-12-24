/**
 * Category contracts shared by client and server. Only `zod` here.
 * Two levels: macro-categories (parentId null, e.g. "Cibo") and subcategories. Places always use a subcategory.
 * Common categories are managed by admins; personal subcategories belong to one user and only they see them.
 * Error messages are i18n keys (categories.errors.*).
 */
import { z } from 'zod';

/** Phosphor icon names a category may use. The client maps them to components; the server only checks the list. */
export const CATEGORY_ICONS = [
  'ForkKnife',
  'CookingPot',
  'Pizza',
  'Hamburger',
  'BowlFood',
  'Fish',
  'Shrimp',
  'Cheese',
  'Egg',
  'Carrot',
  'Pepper',
  'Avocado',
  'OrangeSlice',
  'Grains',
  'Bread',
  'Cake',
  'Cookie',
  'IceCream',
  'Popcorn',
  'Coffee',
  'CoffeeBean',
  'BeerStein',
  'BeerBottle',
  'PintGlass',
  'Wine',
  'Champagne',
  'Brandy',
  'Martini',
  'Truck',
  'Storefront',
  'Basket',
  'ShoppingBag',
  'Barn',
  'Leaf',
  'Flower',
  'Cactus',
  'Tree',
  'Park',
  'Mountains',
  'Island',
  'Sun',
  'Umbrella',
  'Boat',
  'Bicycle',
  'Tent',
  'Bed',
  'Ticket',
  'MaskHappy',
  'FilmSlate',
  'MusicNotes',
  'Books',
  'Bank',
  'Church',
  'Lighthouse',
  'Camera',
  'Gift',
  'Heart',
  'Star',
  'Sparkle',
  'MapPin',
] as const;
export type CategoryIcon = (typeof CATEGORY_ICONS)[number];

export const CATEGORY_NAME_MAX = 60;

/** Trimmed, single-spaced, 1-60 code points. */
export const categoryNameSchema = z
  .string()
  .transform((v) => v.normalize('NFC').replace(/\s+/g, ' ').trim())
  .pipe(z.string().min(1, 'categories.errors.name_required').max(CATEGORY_NAME_MAX, 'categories.errors.name_too_long'));
const optionalName = z
  .string()
  .transform((v) => v.normalize('NFC').replace(/\s+/g, ' ').trim())
  .pipe(z.string().max(CATEGORY_NAME_MAX, 'categories.errors.name_too_long'))
  .transform((v) => (v === '' ? null : v))
  .nullable();
const iconSchema = z.enum(CATEGORY_ICONS, 'categories.errors.icon_invalid');
const idSchema = z.uuid('categories.errors.invalid');

// ─── Requests ───────────────────────────────────────────────────────────────
/** POST /api/categories/personal: a personal subcategory under a common macro-category. */
export const createPersonalCategoryRequest = z.strictObject({
  parentId: idSchema,
  name: categoryNameSchema,
  icon: iconSchema,
});
/** PATCH /api/categories/personal/:id */
export const updatePersonalCategoryRequest = z.strictObject({
  name: categoryNameSchema.optional(),
  icon: iconSchema.optional(),
  archived: z.boolean().optional(),
});

/** POST /api/admin/categories: parentId null creates a macro-category. */
export const createCommonCategoryRequest = z.strictObject({
  parentId: idSchema.nullable(),
  /** Italian name (shown in every language when nameEn is missing). */
  name: categoryNameSchema,
  nameEn: optionalName.optional(),
  icon: iconSchema,
});
/** PATCH /api/admin/categories/:id. Renaming a built-in category replaces its translated name. */
export const updateCommonCategoryRequest = z.strictObject({
  name: categoryNameSchema.optional(),
  nameEn: optionalName.optional(),
  icon: iconSchema.optional(),
  archived: z.boolean().optional(),
});
/** PUT /api/admin/categories/order: the full ordered list of the children of parentId (null = macros). */
export const reorderCategoriesRequest = z.strictObject({
  parentId: idSchema.nullable(),
  ids: z.array(idSchema).min(1).max(200),
});
/** POST /api/admin/categories/:id/move-places: moves every place (all users, trash included) to another subcategory. */
export const movePlacesRequest = z.strictObject({ targetId: idSchema });

export type CreatePersonalCategoryRequest = z.input<typeof createPersonalCategoryRequest>;
export type UpdatePersonalCategoryRequest = z.input<typeof updatePersonalCategoryRequest>;
export type CreateCommonCategoryRequest = z.input<typeof createCommonCategoryRequest>;
export type UpdateCommonCategoryRequest = z.input<typeof updateCommonCategoryRequest>;

// ─── Responses ──────────────────────────────────────────────────────────────
export interface CategoryDto {
  id: string;
  /** Null for macro-categories. */
  parentId: string | null;
  kind: 'common' | 'personal';
  /** i18n key for built-in categories (e.g. "categories.pizzeria"); null once renamed or for created ones. */
  nameKey: string | null;
  /** Italian / only name of created common categories, the user's own name for personal ones. */
  name: string | null;
  /** English name of a created common category, when given. */
  nameEn: string | null;
  icon: CategoryIcon;
  sortOrder: number;
  archived: boolean;
  /**
   * Places using it. GET /api/categories: the caller's own places (trash included).
   * GET /api/admin/categories: all users' places.
   */
  placeCount: number;
}

/**
 * GET /api/categories: common categories plus the caller's personal ones, archived included (flagged),
 * sorted by sortOrder then name. GET /api/admin/categories: common ones only.
 */
export interface CategoriesResponse {
  categories: CategoryDto[];
}

/** Names of the built-in categories by i18n key, for files made by the server. Same texts as the client's (tested). */
export const BUILTIN_CATEGORY_NAMES: Record<string, { it: string; en: string } | undefined> = {
  'categories.cibo': { it: 'Cibo', en: 'Food' },
  'categories.ristorante': { it: 'Ristorante', en: 'Restaurant' },
  'categories.trattoria_osteria': { it: 'Trattoria e osteria', en: 'Trattoria and osteria' },
  'categories.pizzeria': { it: 'Pizzeria', en: 'Pizzeria' },
  'categories.pub': { it: 'Pub', en: 'Pub' },
  'categories.birreria_birrificio': { it: 'Birreria e birrificio', en: 'Beer hall and brewery' },
  'categories.bar_caffetteria': { it: 'Bar e caffetteria', en: 'Café' },
  'categories.cocktail_bar': { it: 'Cocktail bar', en: 'Cocktail bar' },
  'categories.enoteca_wine_bar': { it: 'Enoteca e wine bar', en: 'Wine bar' },
  'categories.gelateria': { it: 'Gelateria', en: 'Ice cream shop' },
  'categories.pasticceria': { it: 'Pasticceria', en: 'Pastry shop' },
  'categories.panificio_forno': { it: 'Panificio e forno', en: 'Bakery' },
  'categories.paninoteca': { it: 'Paninoteca', en: 'Sandwich shop' },
  'categories.street_food': { it: 'Street food', en: 'Street food' },
  'categories.cucina_etnica': { it: 'Cucina etnica', en: 'International cuisine' },
  'categories.agriturismo': { it: 'Agriturismo', en: 'Farm stay' },
};
