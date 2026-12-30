import { act } from '@testing-library/react';
import type {
  ListDetail,
  ListMember,
  ListPlaceDetail,
  ListPlaceDto,
  ListPlacesResponse,
  ListSummary,
} from '@shared/lists';
import { toast } from 'sonner';
import { vi } from 'vitest';
import i18n from '../i18n';
import { resetPreferences } from '../lib/preferences';
import { CATEGORIES } from './harness';

export const PIZZERIA = CATEGORIES[1]!.id;
export const CIBO = CATEGORIES[0]!.id;
const NOW = '2026-12-10T10:00:00.000Z';

const initials = { kind: 'initials', illustration: null, photoUrl: null } as const;
export const MARIO: ListMember = { userId: 'u1', name: 'Mario', avatar: initials, isOwner: true };
export const MARTA: ListMember = { userId: 'u2', name: 'Marta', avatar: initials, isOwner: false };

export const DETAIL: ListDetail = {
  id: 'l1',
  name: 'Noi due',
  isOwner: true,
  members: [MARIO, MARTA],
  shareOpinions: false,
  placeCount: 3,
  invites: [],
  linkExpiresAt: null,
};
/** The same list, as somebody who did not create it sees it. */
export const AS_MEMBER: ListDetail = {
  ...DETAIL,
  isOwner: false,
  members: [
    { ...MARTA, isOwner: true },
    { ...MARIO, isOwner: false },
  ],
  invites: null,
};

export const SUMMARY: ListSummary = {
  id: 'l1',
  name: 'Noi due',
  isOwner: true,
  members: [MARIO, MARTA],
  placeCount: 3,
  triedCount: 1,
  newCount: 1,
};

export const row = (p: Partial<ListPlaceDto> & Pick<ListPlaceDto, 'id' | 'name'>): ListPlaceDto => ({
  categoryId: PIZZERIA,
  address: null,
  city: 'Napoli',
  mapUrl: null,
  phone: null,
  website: null,
  coords: null,
  addedBy: { userId: 'u2', name: 'Marta', avatar: initials },
  createdAt: NOW,
  updatedAt: NOW,
  isNew: false,
  tried: false,
  myPlaceId: null,
  opinions: [],
  ...p,
});

export const PLACES: ListPlacesResponse = {
  items: [
    row({ id: 'r1', name: 'Osteria Nuova', isNew: true }),
    row({
      id: 'r2',
      name: 'Pizzeria Luna',
      tried: true,
      myPlaceId: 'p1',
      opinions: [
        { userId: 'u1', rating: 5, visitCount: 1 },
        { userId: 'u2', rating: 4, visitCount: 2 },
      ],
    }),
    row({ id: 'r3', name: 'Forno Spighe' }),
  ],
  counts: { tried: 1, toTry: 2 },
};

export const placeDetail = (p: Partial<ListPlaceDetail> = {}): ListPlaceDetail => {
  const { opinions: _, ...base } = row({ id: 'r1', name: 'Osteria Nuova', address: 'Via del Faro 8' });
  return { ...base, opinions: [], suggestion: null, ...p };
};

/** After each test: toasts, stubs, the address and the device preferences. */
export async function reset() {
  act(() => void toast.dismiss());
  vi.unstubAllGlobals();
  resetPreferences();
  sessionStorage.clear();
  window.history.pushState({}, '', '/');
  await i18n.changeLanguage('it');
}
