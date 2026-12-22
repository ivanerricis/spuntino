import { describe, expect, it } from 'vitest';
import type { GeocodeResult } from '@shared/profile';
import { haversineMeters, mergeResults } from './routes';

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

  it('caps the list at 8, OpenStreetMap results first', () => {
    const osm = Array.from({ length: 6 }, (_, i) => result(`Osm ${i}`, 40 + i, 9));
    const extra = Array.from({ length: 6 }, (_, i) => ov(`Over ${i}`, 30 + i, 9));
    const merged = mergeResults(osm, extra);
    expect(merged).toHaveLength(8);
    expect(merged.slice(0, 6)).toEqual(osm);
    expect(merged.slice(6).map((r) => r.name)).toEqual(['Over 0', 'Over 1']);
    expect(
      mergeResults(
        Array.from({ length: 12 }, (_, i) => result(`O${i}`, i, i)),
        extra,
      ),
    ).toHaveLength(8);
    expect(mergeResults(osm, extra, 3)).toHaveLength(3);
  });
});
