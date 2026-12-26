import { PLACE_NAME_MAX } from '@shared/places';

/** What another app shared with Spuntino (manifest `share_target`), as the add form can use it. */
export interface SharedPlace {
  name: string;
  address: string;
  mapUrl: string;
  coords: { lat: number; lng: number } | null;
}

const LINK = /https?:\/\/[^\s<>"]+/i;
const NUMBER = String.raw`(-?\d{1,3}\.\d+)`;
/** Where map links write a position: the pin itself first, then the centre of the view. */
const POSITIONS = [
  new RegExp(`!3d${NUMBER}!4d${NUMBER}`),
  new RegExp(String.raw`[?&](?:q|query|ll|daddr|destination)=(?:loc:)?${NUMBER}(?:,|%2C)\+?${NUMBER}`, 'i'),
  new RegExp(String.raw`[?&]mlat=${NUMBER}&mlon=${NUMBER}`),
  new RegExp(String.raw`/search/${NUMBER},\+?${NUMBER}`),
  new RegExp(`/@${NUMBER},${NUMBER}`),
];

export function positionIn(link: string): SharedPlace['coords'] {
  for (const pattern of POSITIONS) {
    const found = pattern.exec(link);
    if (!found) continue;
    const [lat, lng] = [Number(found[1]), Number(found[2])];
    if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180) return { lat, lng };
  }
  return null;
}

/**
 * Reads a share. Android puts the link in `text` more often than in `url`: Google Maps sends the name, the
 * address and a short link, one per line. A short link stays as it is: opening it would tell Google who is
 * looking. Null when there is nothing to fill in.
 */
export function readShared(params: URLSearchParams): SharedPlace | null {
  const [title, text, url] = ['title', 'text', 'url'].map((key) => (params.get(key) ?? '').trim()) as [
    string,
    string,
    string,
  ];
  const mapUrl = (LINK.exec(url) ?? LINK.exec(text) ?? LINK.exec(title))?.[0] ?? '';
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.replace(LINK, '').trim())
    .filter(Boolean);
  const titled = title.replace(LINK, '').trim();
  const name = titled || (lines[0] ?? '');
  const rest = lines.filter((line) => line !== name);
  // "Via Roma 1, 80100 Napoli": a comma and a number. Anything else (a phone, a sentence) is left out.
  const address = rest.find((line) => /,/.test(line) && /\d/.test(line) && line.length <= 200) ?? '';
  if (!name && !mapUrl) return null;
  return { name: name.slice(0, PLACE_NAME_MAX), address, mapUrl, coords: positionIn(mapUrl) };
}
