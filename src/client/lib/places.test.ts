import { describe, expect, it } from 'vitest';
import { googleMapsUrl, mapsUrl } from './places';

const AT = {
  name: 'Da Michele',
  address: 'Via Cesare Sersale 1',
  city: 'Napoli',
  coords: { lat: 40.8497, lng: 14.2633 },
};
const NO_COORDS = { ...AT, coords: null };

describe('mapsUrl', () => {
  it('uses the coordinates when the place has them', () => {
    expect(mapsUrl(AT, 'google')).toBe(googleMapsUrl(AT));
    expect(mapsUrl(AT, 'google')).toContain('query=40.8497%2C14.2633');
    expect(mapsUrl(AT, 'apple')).toBe('https://maps.apple.com/?ll=40.8497,14.2633&q=Da%20Michele');
    expect(mapsUrl(AT, 'osm')).toBe('https://www.openstreetmap.org/?mlat=40.8497&mlon=14.2633#map=18/40.8497/14.2633');
    expect(mapsUrl(AT, 'waze')).toBe('https://waze.com/ul?ll=40.8497,14.2633&navigate=yes');
  });

  it('otherwise searches for name, address and city, encoded', () => {
    const q = encodeURIComponent('Da Michele, Via Cesare Sersale 1, Napoli');
    expect(mapsUrl(NO_COORDS, 'google')).toBe(`https://www.google.com/maps/search/?api=1&query=${q}`);
    expect(mapsUrl(NO_COORDS, 'apple')).toBe(`https://maps.apple.com/?q=${q}`);
    expect(mapsUrl(NO_COORDS, 'osm')).toBe(`https://www.openstreetmap.org/search?query=${q}`);
    expect(mapsUrl(NO_COORDS, 'waze')).toBe(`https://waze.com/ul?q=${q}&navigate=yes`);
  });

  it('never lets a name break out of the query string', () => {
    const url = new URL(mapsUrl({ ...NO_COORDS, name: 'A&B #1?x=y' }, 'apple'));
    expect(url.searchParams.get('q')).toBe('A&B #1?x=y, Via Cesare Sersale 1, Napoli');
    expect(url.hash).toBe('');
  });
});
