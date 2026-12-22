import { describe, expect, it } from 'vitest';
import { normalizeForSearch, placeSearchText } from './text';

describe('normalizeForSearch', () => {
  it('removes accents, lowercases and collapses spaces', () => {
    expect(normalizeForSearch('  Caffè   PEDROCCHI ')).toBe('caffe pedrocchi');
    expect(normalizeForSearch('Città – Perché')).toBe('citta – perche');
  });
  it('folds compatibility characters', () => {
    expect(normalizeForSearch('ﬁore')).toBe('fiore');
  });
});

describe('placeSearchText', () => {
  it('joins name, city and notes', () => {
    expect(placeSearchText({ name: 'Pizzeria Già', city: 'Napoli', notes: null })).toBe('pizzeria gia napoli');
  });
  it('includes the review of every visit', () => {
    expect(
      placeSearchText({
        name: 'Osteria',
        city: null,
        notes: 'Da provare',
        reviews: ['Ottima  Carbonara', null, 'Caffè'],
      }),
    ).toBe('osteria da provare ottima carbonara caffe');
  });
});
