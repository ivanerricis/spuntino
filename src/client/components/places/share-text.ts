import type { PlaceDto } from '@shared/places';
import { googleMapsUrl } from '@/lib/places';

/** Plain text for messaging apps: name, category, rating, address and a Google Maps link. Nothing private. */
export function shareText(
  place: Pick<PlaceDto, 'name' | 'address' | 'city' | 'coords' | 'rating' | 'status'>,
  category: string,
): string {
  // Half stars as "½": the same in every language.
  const stars =
    place.status === 'visited' && place.rating
      ? ` ${'★'.repeat(Math.floor(place.rating))}${place.rating % 1 ? '½' : ''}`
      : '';
  const where = [place.address, place.city].filter(Boolean).join(', ');
  return [`${place.name} · ${category}${stars}`, where, googleMapsUrl(place)].filter(Boolean).join('\n');
}
