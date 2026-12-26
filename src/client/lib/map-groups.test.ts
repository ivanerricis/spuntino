import { describe, expect, it } from 'vitest';
import { groupPins } from './map-groups';

const at = (id: string, lat: number, lng: number) => ({ id, coords: { lat, lng } });
/** One degree is one pixel: distances are easy to read. */
const flat = (c: { lat: number; lng: number }) => ({ x: c.lng, y: c.lat });

describe('groupPins', () => {
  it('joins only the places that would overlap, also across the edge of a cell', () => {
    const groups = groupPins([at('a', 9, 9), at('b', 11, 11), at('c', 50, 50)], flat, 10);
    expect(groups.map((g) => g.key)).toEqual(['a,b', 'c']);
    expect(groups[0]).toMatchObject({ lat: 10, lng: 10 });
    expect(groups[1]).toMatchObject({ lat: 50, lng: 50 });
  });

  it('keeps places at least the size apart, and never loses one', () => {
    const points = Array.from({ length: 200 }, (_, i) => at(`p${i}`, (i * 7) % 60, (i * 13) % 60));
    const groups = groupPins(points, flat, 10);
    expect(groups.flatMap((g) => g.items.map((p) => p.id)).sort()).toEqual(points.map((p) => p.id).sort());
    expect(groupPins([at('a', 0, 0), at('b', 0, 10)], flat, 10)).toHaveLength(2);
  });

  it('works with nothing to group', () => {
    expect(groupPins([], flat, 10)).toEqual([]);
  });
});
