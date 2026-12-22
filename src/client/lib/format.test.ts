import { describe, expect, it } from 'vitest';
import { currencyOptions, formatMoney, formatRating, parseAmount } from './format';

describe('formatRating', () => {
  it('uses the comma in Italian, the dot in English, and no decimals for whole numbers', () => {
    expect(formatRating(3.5, 'it')).toBe('3,5');
    expect(formatRating(3.5, 'en')).toBe('3.5');
    expect(formatRating(4, 'it')).toBe('4');
    expect(formatRating(0.5, 'it')).toBe('0,5');
  });
});

describe('formatMoney', () => {
  it('formats in the currency of the visit', () => {
    expect(formatMoney(23.5, 'EUR', 'it')).toMatch(/^23,50\s€$/);
    expect(formatMoney(23.5, 'USD', 'en')).toBe('$23.50');
  });
  it('does not break on an unknown code', () => {
    expect(formatMoney(5, 'xx', 'it')).toBe('5.00 xx');
  });
});

describe('parseAmount', () => {
  it.each([
    ['12', 12],
    ['12,50', 12.5],
    ['12.5', 12.5],
    ['0,99', 0.99],
    [' 7 ', 7],
    ['1.234,50', 1234.5],
    ['1,234.50', 1234.5],
    ['1.234', 1234],
  ])('reads %j as %d', (text, value) => {
    expect(parseAmount(text)).toBe(value);
  });
  it.each(['', 'abc', '-3', '1,2,3', '12 euro', ','])('refuses %j', (text) => {
    expect(parseAmount(text)).toBeNull();
  });
});

describe('currencyOptions', () => {
  it('puts EUR, USD, GBP and CHF first, then the rest, named in the language', () => {
    const list = currencyOptions('it');
    expect(list.slice(0, 4).map((c) => c.code)).toEqual(['EUR', 'USD', 'GBP', 'CHF']);
    expect(list[0]!.label).toMatch(/^EUR · /);
    expect(list.length).toBeGreaterThan(50);
    expect(new Set(list.map((c) => c.code)).size).toBe(list.length);
  });
});
