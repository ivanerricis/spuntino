import {
  IMPORT_MAX_ITEMS,
  PLACE_ADDRESS_MAX,
  PLACE_CITY_MAX,
  PLACE_MAP_URL_MAX,
  PLACE_NAME_MAX,
  PLACE_NOTES_MAX,
} from '@shared/places';
import { positionIn } from './shared-place';
import { unzip } from './unzip';

/**
 * Reads what Google Takeout exports of the places saved on Google Maps, on the device:
 * - "Saved": a CSV for every list, with title, note and link (rarely a position);
 * - "Maps (your places)": a GeoJSON with the starred places, with position and address.
 */
export interface ImportedPlace {
  name: string;
  notes: string;
  mapUrl: string;
  address: string;
  city: string;
  coords: { lat: number; lng: number } | null;
}
export interface ImportedList {
  /** Null for the starred places, which have no list name. */
  name: string | null;
  places: ImportedPlace[];
}

/** Far above any real list; a wrong file is refused instead of filling the memory. */
const MAX_FILE_BYTES = 20 * 1024 * 1024;

export async function readGoogleExport(files: readonly File[]): Promise<ImportedList[]> {
  const lists: ImportedList[] = [];
  for (const file of files) {
    const entries = /\.zip$/i.test(file.name)
      ? await unzip(file, (name) => /\.(csv|json)$/i.test(name), MAX_FILE_BYTES)
      : [{ name: file.name, text: file.size <= MAX_FILE_BYTES ? await file.text() : '' }];
    for (const { name, text } of entries) {
      const isJson = /\.json$/i.test(name);
      const places = distinct(isJson ? readStarred(text) : readList(text)).slice(0, IMPORT_MAX_ITEMS);
      if (places.length === 0) continue;
      const title = name
        .split('/')
        .pop()!
        .replace(/\.csv$/i, '');
      lists.push({ name: isJson ? null : title, places });
    }
  }
  return lists;
}

function isGoogleMaps(link: string): boolean {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return false;
  if (url.hostname === 'maps.app.goo.gl') return true;
  if (url.hostname === 'goo.gl') return url.pathname.startsWith('/maps');
  if (/^maps\.google\.[a-z.]+$/.test(url.hostname)) return true;
  return /^(www\.)?google\.[a-z.]+$/.test(url.hostname) && url.pathname.startsWith('/maps');
}

const cut = (text: string, max: number) => [...text.trim()].slice(0, max).join('').trim();

function placeOf(raw: {
  name: string;
  notes?: string;
  link: string;
  address?: string;
  coords?: ImportedPlace['coords'];
}) {
  const address = raw.address?.replace(/\s+/g, ' ') ?? '';
  return {
    name: cut(raw.name.replace(/\s+/g, ' '), PLACE_NAME_MAX),
    notes: cut(raw.notes ?? '', PLACE_NOTES_MAX),
    mapUrl: raw.link.length <= PLACE_MAP_URL_MAX ? raw.link : '',
    address: cut(address, PLACE_ADDRESS_MAX),
    city: cut(cityIn(address), PLACE_CITY_MAX),
    coords: raw.coords ?? positionIn(raw.link),
  };
}

/** "Via Roma 1, 80100 Napoli NA, Italia": the town after an Italian postcode. Anything else is left empty. */
function cityIn(address: string): string {
  return /(?:^|[\s,])\d{5}\s+([^,\d]+?)(?:\s+[A-Z]{2})?\s*(?:,|$)/.exec(address)?.[1] ?? '';
}

/** One list. The column names are in the language of the Google account, except URL. */
function readList(text: string): ImportedPlace[] {
  const rows = parseCsv(text);
  const isLink = (cell: string) => cell.trim().toUpperCase() === 'URL';
  const header = rows.findIndex((row) => row.some(isLink));
  if (header < 0) return [];
  const link = rows[header]!.findIndex(isLink);
  return rows
    .slice(header + 1)
    .map((row) => ({
      name: row[0] ?? '',
      // The note comes before the link, the comment is the last column.
      notes: [link > 1 ? row[1] : '', row.length > link + 1 ? row.at(-1) : '']
        .map((v) => v?.trim())
        .filter(Boolean)
        .join('\n'),
      link: (row[link] ?? '').trim(),
    }))
    .filter((row) => row.name.trim() && isGoogleMaps(row.link))
    .map(placeOf);
}

type Json = Record<string, unknown>;
const object = (value: unknown): Json => (value && typeof value === 'object' ? (value as Json) : {});
const string = (value: unknown): string => (typeof value === 'string' ? value : '');

/** The starred places. Older exports write the same things with other names. */
function readStarred(text: string): ImportedPlace[] {
  let features: unknown;
  try {
    features = object(JSON.parse(text)).features;
  } catch {
    return [];
  }
  if (!Array.isArray(features)) return [];
  return features.flatMap((feature: unknown) => {
    const properties = object(object(feature).properties);
    // The reviews are in a file of the same shape: they are not saved places.
    if ('five_star_rating_published' in properties) return [];
    const location = object(properties.location ?? properties.Location);
    const link = string(properties.google_maps_url) || string(properties['Google Maps URL']);
    const name = string(location.name) || string(location['Business Name']) || string(properties.Title);
    if (!name.trim() || !isGoogleMaps(link)) return [];
    const point = object(object(feature).geometry).coordinates;
    const [lng, lat] = (Array.isArray(point) ? point : []) as unknown[];
    const valid =
      typeof lat === 'number' &&
      typeof lng === 'number' &&
      Math.abs(lat) <= 90 &&
      Math.abs(lng) <= 180 &&
      // Google writes 0, 0 for a position it does not know.
      (lat !== 0 || lng !== 0);
    return [
      placeOf({
        name,
        link,
        address: string(location.address) || string(location.Address),
        coords: valid ? { lat, lng } : null,
      }),
    ];
  });
}

function distinct(places: ImportedPlace[]): ImportedPlace[] {
  const seen = new Set<string>();
  return places.filter((p) => {
    const key = p.mapUrl || p.name;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** RFC 4180: quoted cells may hold commas, line breaks and doubled quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const input = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < input.length; i++) {
    const char = input[i]!;
    if (quoted) {
      if (char !== '"') cell += char;
      else if (input[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = false;
    } else if (char === '"' && cell === '') quoted = true;
    else if (char === ',') {
      row.push(cell);
      cell = '';
    } else if (char === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else if (char !== '\r') cell += char;
  }
  if (cell || row.length) rows.push([...row, cell]);
  return rows;
}
