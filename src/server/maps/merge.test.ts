import { describe, expect, it } from 'vitest';
import type { GeocodeResult } from '@shared/profile';
import { haversineMeters, listResults, mergeResults, rankResults } from './routes';

const result = (name: string, lat: number, lng: number, over: Partial<GeocodeResult> = {}): GeocodeResult => ({
  label: `${name}, Italia`,
  name,
  kind: 'amenity:restaurant',
  cuisine: null,
  lat,
  lng,
  city: null,
  address: null,
  ...over,
});
const ov = (name: string, lat: number, lng: number) => result(name, lat, lng, { source: 'overture' });

describe('haversineMeters', () => {
  it('measures short and long distances', () => {
    expect(haversineMeters({ lat: 45, lng: 9 }, { lat: 45, lng: 9 })).toBe(0);
    // 0.001 degrees of latitude is about 111 m
    expect(haversineMeters({ lat: 45, lng: 9 }, { lat: 45.001, lng: 9 })).toBeCloseTo(111.2, 0);
    // Padova - Milano, roughly 200 km
    const d = haversineMeters({ lat: 45.4064, lng: 11.8768 }, { lat: 45.4642, lng: 9.19 });
    expect(d / 1000).toBeGreaterThan(200);
    expect(d / 1000).toBeLessThan(215);
  });
});

describe('mergeResults', () => {
  it('puts OpenStreetMap first and appends the Overture venues', () => {
    const osm = [result('Bar Uno', 45, 9)];
    const extra = [ov('Trattoria Due', 45.01, 9.01), ov('Pizzeria Tre', 45.02, 9.02)];
    expect(mergeResults(osm, extra).map((r) => r.name)).toEqual(['Bar Uno', 'Trattoria Due', 'Pizzeria Tre']);
    expect(mergeResults([], extra)).toEqual(extra);
    expect(mergeResults(osm, [])).toEqual(osm);
  });

  it('drops an Overture venue within 150 m of an OpenStreetMap one with the same name', () => {
    const osm = [result('Pizzeria Da Gino', 45, 9)];
    // about 100 m away
    const near = ov('PIZZERIA  da gino', 45.0009, 9);
    expect(mergeResults(osm, [near])).toEqual(osm);
  });

  it('takes from it the phone and website that OpenStreetMap is missing', () => {
    const osm = [result('Pizzeria Da Gino', 45, 9, { phone: '049 111' }), result('Bar Uno', 45, 9)];
    const twin = { ...ov('Da Gino', 45, 9), phone: '049 222', website: 'https://gino.example' };
    expect(mergeResults(osm, [twin])).toEqual([{ ...osm[0], website: 'https://gino.example' }, osm[1]]);
  });

  it('drops it when one name contains the other, accents aside', () => {
    const osm = [result('Caffè Pedrocchi', 45, 9)];
    expect(mergeResults(osm, [ov('Pedrocchi', 45.0001, 9)])).toEqual(osm);
    expect(mergeResults([result('Pedrocchi', 45, 9)], [ov('Antico Caffe Pedrocchi', 45, 9.0001)])).toHaveLength(1);
  });

  it('uses the first part of the label when the OpenStreetMap result has no name', () => {
    const osm = [result('x', 45, 9, { name: null, label: 'Bar Sport, Via Roma, Italia' })];
    expect(mergeResults(osm, [ov('Bar Sport', 45, 9)])).toEqual(osm);
  });

  it('keeps the same name when it is far away, and a near venue with another name', () => {
    const osm = [result('Pizzeria Da Gino', 45, 9)];
    const far = ov('Pizzeria Da Gino', 45.01, 9); // about 1.1 km
    const other = ov('Gelateria Bianca', 45.0001, 9);
    expect(mergeResults(osm, [far, other])).toEqual([...osm, far, other]);
  });

  it('keeps an Overture venue at exactly the limit of 150 m out of the duplicates', () => {
    const osm = [result('Bar Luna', 45, 9)];
    // 0.00136 degrees is about 151 m
    expect(mergeResults(osm, [ov('Bar Luna', 45.00136, 9)])).toHaveLength(2);
  });
});

const at = (name: string, city: string, lat: number, lng: number, country = 'IT') =>
  result(name, lat, lng, { label: `${name}, ${city}`, city, country });
const MILAN = { lat: 45.46, lng: 9.19 };

describe('rankResults', () => {
  const miami = at('Sorbillo Pizzeria', 'Miami Beach', 25.8, -80.1, 'US');
  const naples = at('Sorbillo', 'Napoli', 40.85, 14.26);
  const genoa = at('Sorbillo', 'Genova', 44.4, 8.93);
  const milan = at('Gino Sorbillo', 'Milano', 45.47, 9.2);

  it('puts the Italian results first and otherwise keeps the order', () => {
    expect(rankResults([miami, naples, genoa], 'sorbillo')).toEqual([naples, genoa, miami]);
    const unknown = result('Sorbillo', 1, 1);
    expect(rankResults([miami, unknown, naples], 'sorbillo')).toEqual([unknown, naples, miami]);
  });

  it('knowing where the user is, puts the closest Italian ones first', () => {
    expect(rankResults([miami, naples, genoa, milan], 'sorbillo', MILAN)).toEqual([milan, genoa, naples, miami]);
    // Even from abroad, Italy comes first.
    expect(rankResults([miami, naples], 'sorbillo', { lat: 25.8, lng: -80.1 })).toEqual([naples, miami]);
  });

  it('a town in the query counts more than the distance', () => {
    expect(rankResults([milan, genoa, naples], 'Sorbillo, Napoli', MILAN)).toEqual([naples, milan, genoa]);
  });
});

describe('listResults', () => {
  const osm = Array.from({ length: 12 }, (_, i) => result(`Osm ${i}`, 40 + i / 10, 9));
  const extra = Array.from({ length: 6 }, (_, i) => ov(`Over ${i}`, 45.4 + i / 100, 9.1));

  it('shows 8 at most: OpenStreetMap first, with room for two Overture venues', () => {
    const names = listResults(osm, extra, 'x').map((r) => r.name);
    expect(names).toEqual([...osm.slice(0, 6).map((r) => r.name), 'Over 0', 'Over 1']);
    expect(listResults(osm, [], 'x')).toEqual(osm.slice(0, 8));
  });

  it('knowing where the user is, only the distance decides', () => {
    expect(
      listResults(osm, extra, 'x', MILAN)
        .slice(0, 6)
        .every((r) => r.source === 'overture'),
    ).toBe(true);
  });
});
