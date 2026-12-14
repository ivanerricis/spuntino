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
  it('joins name, city and review', () => {
    expect(placeSearchText({ name: 'Pizzeria Già', city: 'Napoli', review: null })).toBe('pizzeria gia napoli');
  });
});
