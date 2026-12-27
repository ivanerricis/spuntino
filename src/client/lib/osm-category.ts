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

/** Words of a place's name that say what it is, Italian and English; the first that matches wins. */
const NAME_WORDS: [RegExp, string][] = [
  [/\b(pizz\w*)\b/i, 'categories.pizzeria'],
  [/\b(gelat\w*|ice cream)\b/i, 'categories.gelateria'],
  [/\b(pasticc\w*|patisserie)\b/i, 'categories.pasticceria'],
  [/\b(panific\w*|forno|bakery)\b/i, 'categories.panificio_forno'],
  [/\b(enotec\w*|wine bar)\b/i, 'categories.enoteca_wine_bar'],
  [/\b(birr\w*|brewery)\b/i, 'categories.birreria_birrificio'],
  [/\b(paninotec\w*|panin\w*)\b/i, 'categories.paninoteca'],
  [/\bpub\b/i, 'categories.pub'],
  [/\b(sushi|ramen|kebab|thai|poke)\b/i, 'categories.cucina_etnica'],
  [/\bagrituris\w*/i, 'categories.agriturismo'],
  [/\b(trattori\w*|osteri\w*)\b/i, 'categories.trattoria_osteria'],
  [/\b(ristorant\w*|restaurant)\b/i, 'categories.ristorante'],
  [/\b(caff[eè]\w*|bar|coffee)(?!\w)/i, 'categories.bar_caffetteria'],
];

/** The usable category a place's name suggests, if any: for places that come without tags. */
export function guessCategoryByName(name: string, categories: CategoryDto[]): CategoryDto | null {
  const key = NAME_WORDS.find(([word]) => word.test(name))?.[1];
  return key ? (categories.find((c) => c.nameKey === key && !c.archived) ?? null) : null;
}
