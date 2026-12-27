import { describe, expect, it } from 'vitest';
import { phoneHref, phoneSchema, readPhone, readWebsite, websiteLabel, websiteSchema } from './contacts';

describe('phoneSchema', () => {
  it('keeps the number as written, one space at a time; empty is null and left out stays out', () => {
    expect(phoneSchema.parse('  +39  081 (55) 5.01-23 ')).toBe('+39 081 (55) 5.01-23');
    expect(phoneSchema.parse(' ')).toBeNull();
    expect(phoneSchema.parse(null)).toBeNull();
    expect(phoneSchema.parse(undefined)).toBeUndefined();
  });
  it.each(['chiamami', '12', '+39 081 int. 4', '1'.repeat(41), '081;tel'])('refuses %s', (v) => {
    expect(phoneSchema.safeParse(v).error?.issues[0]?.message).toBe('places.errors.phone_invalid');
  });
});

describe('websiteSchema', () => {
  it('completes an address without https', () => {
    expect(websiteSchema.parse(' www.locale.example/menu ')).toBe('https://www.locale.example/menu');
    expect(websiteSchema.parse('locale.example:8443')).toBe('https://locale.example:8443');
    expect(websiteSchema.parse('http://locale.example')).toBe('http://locale.example');
    expect(websiteSchema.parse('')).toBeNull();
    expect(websiteSchema.parse(undefined)).toBeUndefined();
  });
  it.each([
    'javascript:alert(1)',
    'data:text/html,x',
    'mailto:a@locale.example',
    'utente@locale.example',
    'locale',
    'due parole',
    `https://locale.example/${'x'.repeat(2048)}`,
  ])('refuses %s', (v) => {
    expect(websiteSchema.safeParse(v).error?.issues[0]?.message).toBe('places.errors.website_invalid');
  });
});

describe('what the sources say', () => {
  it('takes the first usable phone', () => {
    expect(readPhone(['ask', '+390815550123'])).toBe('+39 0815550123');
    expect(readPhone('081 5550123; 081 5550124')).toBe('081 5550123');
    expect(readPhone([undefined, null])).toBeNull();
  });
  it('takes the first website that is not a social page', () => {
    expect(readWebsite(['www.facebook.com/x', 'm.instagram.com/x', 'locale.example'])).toBe('https://locale.example');
    expect(readWebsite('notfacebook.com')).toContain('notfacebook.com');
    expect(readWebsite(['http://', 3])).toBeNull();
  });
});

it('links and labels', () => {
  expect(phoneHref('+39 081 (55) 5.01-23')).toBe('tel:+390815550123');
  expect(websiteLabel('https://www.locale.example/')).toBe('locale.example');
  expect(websiteLabel('http://locale.example/menu')).toBe('locale.example/menu');
});
