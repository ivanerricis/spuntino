import { describe, expect, it } from 'vitest';
import { spendingOf, summaryOf, type PlaceRow } from './dto';
import { aggregateVisits } from './visits';

describe('aggregateVisits', () => {
  it('is "to visit" without visits', () => {
    expect(aggregateVisits([])).toEqual({ visitCount: 0, rating: null, visitedOn: null, status: 'to_visit' });
  });

  it('averages the half stars rounding halves up, and takes the latest day', () => {
    expect(
      aggregateVisits([
        { rating: 8, visitedOn: '2024-05-01' },
        { rating: 7, visitedOn: '2024-03-01' },
      ]),
    ).toEqual({ visitCount: 2, rating: 8, visitedOn: '2024-05-01', status: 'visited' });
    expect(
      aggregateVisits([
        { rating: 1, visitedOn: null },
        { rating: 2, visitedOn: null },
      ]),
    ).toMatchObject({
      rating: 2, // 1.5 half stars rounds up to 2
      visitedOn: null,
    });
    expect(
      aggregateVisits([
        { rating: 10, visitedOn: null },
        { rating: 3, visitedOn: '2020-01-01' },
        { rating: 3, visitedOn: '2019-12-31' },
      ]),
    ).toMatchObject({ rating: 5, visitedOn: '2020-01-01' });
  });
});

describe('spendingOf', () => {
  it('averages per currency in cents, ignoring visits without an amount; most used currency first', () => {
    expect(spendingOf([])).toEqual([]);
    expect(
      spendingOf([
        { spentCents: 1000, currency: 'EUR' },
        { spentCents: 1001, currency: 'EUR' },
        { spentCents: null, currency: null },
        { spentCents: 5000, currency: 'JPY' },
        { spentCents: 100, currency: 'GBP' },
        { spentCents: 100, currency: 'EUR' },
      ]),
    ).toEqual([
      { currency: 'EUR', average: 7, count: 3 }, // (1000 + 1001 + 100) / 3 = 700.33 cents -> 700
      { currency: 'GBP', average: 1, count: 1 },
      { currency: 'JPY', average: 50, count: 1 },
    ]);
  });
});

describe('summaryOf', () => {
  it('shows ratings in stars and the last visit day', () => {
    const row = {
      id: 'p',
      name: 'N',
      categoryId: 'c',
      status: 'visited',
      rating: 7,
      visitCount: 3,
      visitedOn: '2024-01-02',
      city: null,
      lat: null,
      createdAt: new Date('2024-01-01T00:00:00Z'),
      updatedAt: new Date('2024-01-01T00:00:00Z'),
    } as PlaceRow;
    expect(summaryOf(row, null)).toMatchObject({ rating: 3.5, visitCount: 3, lastVisitedOn: '2024-01-02' });
  });
});
