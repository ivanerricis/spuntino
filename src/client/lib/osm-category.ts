import type { CategoryDto } from '@shared/categories';
import type { GeocodeResult } from '@shared/profile';

/**
 * Guess of the built-in category from OpenStreetMap tags (class:type and cuisine). Only a suggestion,
 * used when the user has not chosen a category yet; returns the i18n key of a seeded category.
 */
export function guessCategoryKey(r: Pick<GeocodeResult, 'kind' | 'cuisine'>): string | null {
  const cuisine = r.cuisine ?? '';
  if (cuisine === 'pizza') return 'categories.pizzeria';
  if (cuisine === 'ice_cream' || cuisine === 'frozen_yogurt') return 'categories.gelateria';
  if (cuisine === 'sandwich' || cuisine === 'kebab') return 'categories.paninoteca';
  switch (r.kind) {
    case 'amenity:ice_cream':
      return 'categories.gelateria';
    case 'amenity:cafe':
      return 'categories.bar_caffetteria';
    case 'amenity:bar':
      return cuisine === 'wine' ? 'categories.enoteca_wine_bar' : 'categories.cocktail_bar';
    case 'amenity:pub':
      return 'categories.pub';
    case 'amenity:biergarten':
    case 'craft:brewery':
      return 'categories.birreria_birrificio';
    case 'amenity:fast_food':
      return 'categories.street_food';
    case 'shop:bakery':
      return 'categories.panificio_forno';
    case 'shop:pastry':
    case 'shop:confectionery':
      return 'categories.pasticceria';
    case 'shop:wine':
      return 'categories.enoteca_wine_bar';
    case 'amenity:restaurant':
      if (['regional', 'italian', 'local', ''].includes(cuisine)) return 'categories.ristorante';
      return 'categories.cucina_etnica';
    default:
      return null;
  }
}

/** The usable (not archived) category for a guessed key, if it exists. */
export function guessCategory(r: Pick<GeocodeResult, 'kind' | 'cuisine'>, categories: CategoryDto[]) {
  const key = guessCategoryKey(r);
  return key ? (categories.find((c) => c.nameKey === key && !c.archived) ?? null) : null;
}

const VENUE_CLASSES = new Set(['amenity', 'shop', 'tourism', 'leisure', 'craft', 'historic']);

/** True when the result is a venue (a restaurant, a shop, a museum…), not a street, a building or a town. */
export function isVenue(r: Pick<GeocodeResult, 'kind' | 'name'>): boolean {
  return !!r.name && !!r.kind && VENUE_CLASSES.has(r.kind.split(':')[0]!);
}
