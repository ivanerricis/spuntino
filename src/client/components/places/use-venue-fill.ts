import { useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { CategoryDto } from '@shared/categories';
import { PLACE_NAME_MAX } from '@shared/places';
import type { GeocodeResult } from '@shared/profile';
import { guessCategory, isVenue } from '@/lib/osm-category';
import type { Draft } from '@/lib/place-draft';

/**
 * A venue or point chosen on the map: fills everything it knows (name, address, city, position, category) into the
 * form of a place. Shared by the own places and the ones of a shared list.
 */
export function useVenueFill({
  categories,
  initialName,
  setDraft,
  setFields,
}: {
  /** The ones the category may be guessed from. */
  categories: CategoryDto[];
  /** A name already written by something else than the user. */
  initialName: string | null;
  setDraft: Dispatch<SetStateAction<Draft>>;
  setFields: Dispatch<SetStateAction<Record<string, string>>>;
}) {
  const { t } = useTranslation();
  // The name last written by a lookup: a later lookup may replace it, a name typed by the user is kept.
  const autoName = useRef<string | null>(initialName);
  // The same for phone and website.
  const [autoContacts, setAutoContacts] = useState({ phone: '', website: '' });
  const fillFrom = (r: GeocodeResult | null, coords?: { lat: number; lng: number }) => {
    const guessed = r && isVenue(r) ? guessCategory(r, categories) : null;
    const contacts = r && isVenue(r) ? { phone: r.phone ?? '', website: r.website ?? '' } : autoContacts;
    const contact = (d: Draft, key: 'phone' | 'website') =>
      d[key].trim() === '' || d[key] === autoContacts[key] ? contacts[key] : d[key];
    setDraft((d) => {
      const typedName = d.name.trim() !== '' && d.name !== autoName.current;
      const venue = r && isVenue(r) ? r.name : null;
      const name = !typedName && venue ? venue.slice(0, PLACE_NAME_MAX) : d.name;
      if (name !== d.name) autoName.current = name;
      return {
        ...d,
        coords: coords ?? (r ? { lat: r.lat, lng: r.lng } : d.coords),
        name,
        address: r?.address ?? d.address,
        city: r?.city ?? d.city,
        categoryId: d.categoryId || guessed?.id || '',
        phone: contact(d, 'phone'),
        website: contact(d, 'website'),
      };
    });
    setAutoContacts(contacts);
    setFields(
      ({ name: _n, coords: _c, address: _a, city: _ci, categoryId: _k, phone: _p, website: _w, ...rest }) => rest,
    );
    toast.success(r && isVenue(r) ? t('map.filledFrom', { name: r.name }) : t('map.positionSet'));
  };
  return { fillFrom, autoContacts };
}
