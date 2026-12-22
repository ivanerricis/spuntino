/**
 * Normalises user text for comparison and search: NFKD, accents removed, lowercase, single spaces.
 * "Caffè  Pedrocchi" → "caffe pedrocchi". Used for places.name_normalized and places.search_text.
 */
export function normalizeForSearch(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** Builds places.search_text: name, city, notes and the review of every visit. */
export function placeSearchText(fields: {
  name: string;
  city?: string | null;
  notes?: string | null;
  reviews?: readonly (string | null)[];
}): string {
  return normalizeForSearch([fields.name, fields.city ?? '', fields.notes ?? '', ...(fields.reviews ?? [])].join(' '));
}
