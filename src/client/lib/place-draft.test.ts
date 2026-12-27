import { describe, expect, it } from 'vitest';
import { DEFAULT_CURRENCY } from '@shared/visits';
import { PLACE } from '../test/harness';
import { draftFrom, plainFields, toCreateInput, type Draft } from './place-draft';

const visited = (over: Partial<Draft> = {}): Draft => ({
  ...draftFrom(undefined, 'Napoli'),
  name: 'Sorbillo',
  categoryId: 'c1',
  status: 'visited',
  rating: 4.5,
  ...over,
});

describe('draftFrom', () => {
  it('a new place starts to visit, empty, in the home city', () => {
    expect(draftFrom(undefined, 'Napoli')).toEqual({
      name: '',
      categoryId: '',
      status: 'to_visit',
      notes: '',
      rating: null,
      visitedOn: '',
      review: '',
      spent: '',
      currency: DEFAULT_CURRENCY,
      address: '',
      city: 'Napoli',
      mapUrl: '',
      phone: '',
      website: '',
      coords: null,
      tags: [],
    });
    expect(draftFrom(undefined, null).city).toBe('');
  });

  it('an existing place gives its own fields, not the home city', () => {
    const place = {
      ...PLACE,
      city: 'Roma',
      address: 'Via Uno 1',
      notes: 'nota',
      coords: { lat: 1, lng: 2 },
      tags: ['Romantico'],
    };
    expect(draftFrom(place, 'Napoli')).toMatchObject({
      name: place.name,
      categoryId: place.categoryId,
      status: place.status,
      notes: 'nota',
      address: 'Via Uno 1',
      city: 'Roma',
      coords: { lat: 1, lng: 2 },
      tags: ['Romantico'],
    });
  });
});

describe('toCreateInput', () => {
  it('a place to visit carries no first visit', () => {
    const body = toCreateInput(visited({ status: 'to_visit' }));
    expect(body).toMatchObject({ name: 'Sorbillo', city: 'Napoli', status: 'to_visit' });
    expect(body).not.toHaveProperty('firstVisit');
  });

  it('with no date and no amount sends neither, nor a currency', () => {
    expect(toCreateInput(visited())).toMatchObject({
      status: 'visited',
      firstVisit: { rating: 4.5, visitedOn: null, review: '', spent: null, currency: null },
    });
  });

  it('reads the amount with a comma, and leaves a wrong one or a missing rating to be refused', () => {
    expect(toCreateInput(visited({ spent: '12,50', visitedOn: '2026-01-02' }))).toMatchObject({
      firstVisit: { spent: 12.5, currency: DEFAULT_CURRENCY, visitedOn: '2026-01-02' },
    });
    expect(toCreateInput(visited({ spent: 'abc', rating: null }))).toMatchObject({
      firstVisit: { spent: Number.NaN, rating: Number.NaN },
    });
  });
});

describe('plainFields', () => {
  it('drops only the "firstVisit." prefix', () => {
    expect(plainFields({ 'firstVisit.rating': 'a', name: 'b', 'coords.lat': 'c' })).toEqual({
      rating: 'a',
      name: 'b',
      'coords.lat': 'c',
    });
  });
});
