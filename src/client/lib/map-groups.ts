/** Pins that would overlap on the map become one, with their number. */

export interface MapPoint {
  id: string;
  coords: { lat: number; lng: number };
}

export interface PinGroup<T extends MapPoint> {
  /** Ids of the places inside, in order: the same places are the same group. */
  key: string;
  items: T[];
  /** Middle of the group: where its pin goes. */
  lat: number;
  lng: number;
}

/**
 * Groups the points closer than `size` pixels to the first one of a group. `project` turns a position into pixels
 * at the zoom in use. Only the groups in the neighbouring cells are compared, so many places stay quick.
 */
export function groupPins<T extends MapPoint>(
  points: readonly T[],
  project: (coords: MapPoint['coords']) => { x: number; y: number },
  size: number,
): PinGroup<T>[] {
  const cells = new Map<string, { x: number; y: number; items: T[] }[]>();
  const groups: { x: number; y: number; items: T[] }[] = [];
  for (const point of points) {
    const { x, y } = project(point.coords);
    const col = Math.floor(x / size);
    const row = Math.floor(y / size);
    let home: { x: number; y: number; items: T[] } | undefined;
    for (let c = col - 1; c <= col + 1 && !home; c++) {
      for (let r = row - 1; r <= row + 1 && !home; r++) {
        home = cells.get(`${c}:${r}`)?.find((g) => Math.hypot(g.x - x, g.y - y) < size);
      }
    }
    if (home) {
      home.items.push(point);
      continue;
    }
    const group = { x, y, items: [point] };
    groups.push(group);
    const cell = `${col}:${row}`;
    cells.set(cell, [...(cells.get(cell) ?? []), group]);
  }
  return groups.map(({ items }) => ({
    key: items.map((p) => p.id).join(),
    items,
    lat: items.reduce((sum, p) => sum + p.coords.lat, 0) / items.length,
    lng: items.reduce((sum, p) => sum + p.coords.lng, 0) / items.length,
  }));
}
