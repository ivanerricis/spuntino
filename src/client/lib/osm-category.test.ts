import { describe, expect, it } from 'vitest';
import { guessCategory, guessCategoryByName, guessCategoryKey, isVenue } from './osm-category';
import { CATEGORIES } from '../test/harness';

const g = (kind: string | null, cuisine: string | null = null) => guessCategoryKey({ kind, cuisine });

describe('guessCategoryKey', () => {
  it('maps OpenStreetMap tags to the built-in categories', () => {
    expect(g('amenity:restaurant', 'pizza')).toBe('categories.pizzeria');
    expect(g('amenity:restaurant', 'italian')).toBe('categories.ristorante');
    expect(g('amenity:restaurant')).toBe('categories.ristorante');
    expect(g('amenity:restaurant', 'japanese')).toBe('categories.cucina_etnica');
    expect(g('amenity:ice_cream')).toBe('categories.gelateria');
    expect(g('amenity:cafe', 'ice_cream')).toBe('categories.gelateria');
    expect(g('amenity:cafe')).toBe('categories.bar_caffetteria');
    expect(g('amenity:bar')).toBe('categories.cocktail_bar');
    expect(g('amenity:bar', 'wine')).toBe('categories.enoteca_wine_bar');
    expect(g('shop:wine')).toBe('categories.enoteca_wine_bar');
    expect(g('amenity:pub')).toBe('categories.pub');
    expect(g('craft:brewery')).toBe('categories.birreria_birrificio');
    expect(g('amenity:biergarten')).toBe('categories.birreria_birrificio');
    expect(g('amenity:fast_food')).toBe('categories.street_food');
    expect(g('amenity:fast_food', 'kebab')).toBe('categories.paninoteca');
    expect(g('shop:bakery')).toBe('categories.panificio_forno');
    expect(g('shop:pastry')).toBe('categories.pasticceria');
    expect(g('shop:confectionery')).toBe('categories.pasticceria');
  });

  it('returns nothing for plain addresses and unknown kinds', () => {
    expect(g(null)).toBeNull();
    expect(g('highway:residential')).toBeNull();
  });

  it('finds the usable category, skipping archived ones', () => {
    expect(guessCategory({ kind: 'amenity:restaurant', cuisine: 'pizza' }, CATEGORIES)?.nameKey).toBe(
      'categories.pizzeria',
    );
    const archived = CATEGORIES.map((c) => (c.nameKey === 'categories.pizzeria' ? { ...c, archived: true } : c));
    expect(guessCategory({ kind: 'amenity:restaurant', cuisine: 'pizza' }, archived)).toBeNull();
    expect(guessCategory({ kind: 'amenity:pub', cuisine: null }, CATEGORIES)).toBeNull(); // not in this list
  });
});

describe('isVenue', () => {
  it('accepts venues and rejects streets, buildings and towns', () => {
    expect(isVenue({ name: 'Sorbillo', kind: 'amenity:restaurant' })).toBe(true);
    expect(isVenue({ name: 'Forno', kind: 'shop:bakery' })).toBe(true);
    expect(isVenue({ name: 'Via Roma', kind: 'highway:residential' })).toBe(false);
    expect(isVenue({ name: 'Napoli', kind: 'place:city' })).toBe(false);
    expect(isVenue({ name: null, kind: 'amenity:cafe' })).toBe(false);
    expect(isVenue({ name: 'X', kind: null })).toBe(false);
  });
});

describe('guessCategoryByName', () => {
  it('reads the kind of place from its name, only when the category can be used', () => {
    expect(guessCategoryByName('Antica Pizzeria Da Michele', CATEGORIES)?.nameKey).toBe('categories.pizzeria');
    expect(guessCategoryByName('GELATERIA La Romana', CATEGORIES)?.nameKey).toBe('categories.gelateria');
    expect(guessCategoryByName('Da Gino', CATEGORIES)).toBeNull();
    // Not a bar.
    expect(guessCategoryByName('Barbara', CATEGORIES)).toBeNull();
    const archived = CATEGORIES.map((c) => ({ ...c, archived: true }));
    expect(guessCategoryByName('Pizzeria Sole', archived)).toBeNull();
  });
});
