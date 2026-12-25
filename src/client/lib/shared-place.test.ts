import { describe, expect, it } from 'vitest';
import { readShared } from './shared-place';

const read = (fields: Record<string, string>) => readShared(new URLSearchParams(fields));

describe('readShared', () => {
  it('reads what Google Maps shares on Android: name, address and short link in the text', () => {
    expect(read({ text: 'Da Gino\nVia Roma 1, 80100 Napoli NA\nhttps://maps.example/AbC123' })).toEqual({
      name: 'Da Gino',
      address: 'Via Roma 1, 80100 Napoli NA',
      mapUrl: 'https://maps.example/AbC123',
      coords: null,
    });
  });
  it('prefers the title and the url field, and does not take a phone for an address', () => {
    expect(read({ title: 'Da Gino', text: 'Da Gino\n+39 081 000000', url: 'https://maps.example/x' })).toEqual({
      name: 'Da Gino',
      address: '',
      mapUrl: 'https://maps.example/x',
      coords: null,
    });
  });
  it.each([
    ['https://maps.example/place/Da+Gino/@40.1,14.1,17z/data=!3d40.85!4d14.25', { lat: 40.85, lng: 14.25 }],
    ['https://maps.example/@40.85,14.25,17z', { lat: 40.85, lng: 14.25 }],
    ['https://maps.example/?q=40.85%2C14.25', { lat: 40.85, lng: 14.25 }],
    ['https://osm.example/?mlat=40.85&mlon=14.25#map=17', { lat: 40.85, lng: 14.25 }],
    ['https://maps.example/?q=140.85,14.25', null],
    ['https://social.example/p/xyz', null],
  ])('finds the position in %s', (url, coords) => {
    expect(read({ url })).toMatchObject({ mapUrl: url, coords });
  });
  it('has nothing to offer when nothing was shared, and cuts a long name', () => {
    expect(read({})).toBeNull();
    expect(read({ title: ' ', text: '\n' })).toBeNull();
    expect(read({ title: 'x'.repeat(500) })!.name.length).toBeLessThan(500);
  });
});
