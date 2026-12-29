/**
 * Shared list contracts, client and server. Only `zod` here.
 * A list holds a copy of the common data of places; each member keeps their own places and may show the others their
 * rating, reviews and visit photos. No response here has a field for money, receipts, notes, tags or the name of a
 * personal category. Error messages are i18n keys (lists.errors.*, places.errors.*).
 */
import { z } from 'zod';
import { usernameSchema } from './auth';
import { placeCommonFields, type PhotoDto } from './places';
import type { AvatarDto } from './profile';
import { visitInput } from './visits';

export const LIST_NAME_MAX = 60;
/** Lists a person may own. One handed over to them may take them past it. */
export const LISTS_OWNED_MAX = 50;
export const LIST_MEMBERS_MAX = 20;
export const LIST_PLACES_MAX = 500;
/** Own places added with one request; the app sends more in groups. */
export const LIST_ADD_MAX = 100;
export const LIST_INVITE_DAYS = 30;
export const LIST_LINK_DAYS = 7;
/** How long a removed place can come back. */
export const LIST_REMOVED_KEEP_HOURS = 24;
export const LIST_PLACE_STATUSES = ['tried', 'to_try'] as const;

// ─── Requests ───────────────────────────────────────────────────────────────
const listName = z
  .string()
  .transform((v) => v.normalize('NFC').replace(/\s+/g, ' ').trim())
  .pipe(z.string().min(1, 'lists.errors.name_required').max(LIST_NAME_MAX, 'lists.errors.name_too_long'));
const token = z.string().min(1).max(200);

/** POST /api/lists */
export const listCreateInput = z.strictObject({ name: listName, shareOpinions: z.boolean() });
/** PATCH /api/lists/:id */
export const listRenameInput = z.strictObject({ name: listName });
/** PUT /api/lists/:id/sharing, POST /api/lists/invites/:inviteId/accept */
export const listSharingInput = z.strictObject({ shareOpinions: z.boolean() });
/** POST /api/lists/:id/invites */
export const listInviteInput = z.strictObject({ username: usernameSchema });
/** POST /api/lists/link/preview: the token travels in the body, never in the address. */
export const listTokenInput = z.strictObject({ token });
/** POST /api/lists/link/join */
export const listJoinInput = z.strictObject({ token, shareOpinions: z.boolean() });

/** POST /api/lists/:id/places and PUT /api/lists/:id/places/:placeId. The category may be a common macro. */
export const listPlaceInput = z.strictObject(placeCommonFields);
/** POST /api/lists/:id/places/from-own */
export const listAddOwnInput = z.strictObject({ placeIds: z.array(z.uuid()).min(1).max(LIST_ADD_MAX) });
/** GET /api/lists/:id/places. `q` matches name and city, accents and case ignored. */
export const listPlacesQuery = z.strictObject({
  q: z.string().trim().max(100).optional(),
  status: z.enum(LIST_PLACE_STATUSES).optional(),
});
/** POST /api/lists/:id/places/:placeId/save. The subcategory is needed when the row has none that can be used. */
export const listSaveInput = z.strictObject({ categoryId: z.uuid('places.errors.category_required').optional() });
/** POST /api/lists/:id/places/:placeId/visit: a place the caller does not have yet, saved with its first visit. */
export const listVisitInput = z.strictObject({ ...listSaveInput.shape, visit: visitInput });
/** PUT /api/lists/:id/places/:placeId/link */
export const listLinkPlaceInput = z.strictObject({ placeId: z.uuid() });

export type ListCreateInput = z.input<typeof listCreateInput>;
export type ListPlaceInput = z.input<typeof listPlaceInput>;
export type ListVisitInput = z.input<typeof listVisitInput>;

// ─── Responses ──────────────────────────────────────────────────────────────
/** Somebody as the others see them. */
export interface ListPerson {
  userId: string;
  /** Display name, else username. */
  name: string;
  /** The photo, only between members of a list, is served under the list; to others it shows as initials. */
  avatar: AvatarDto;
}

export interface ListMember extends ListPerson {
  isOwner: boolean;
}

export interface ListSummary {
  id: string;
  name: string;
  isOwner: boolean;
  members: ListMember[];
  placeCount: number;
  /** Places with at least one visit among the opinions the caller can see. */
  triedCount: number;
  /** Places added by others since the caller's last POST /:id/seen. */
  newCount: number;
}

export interface ListInviteReceived {
  id: string;
  listName: string;
  from: ListPerson;
  memberCount: number;
  placeCount: number;
  expiresAt: string;
}

/** GET /api/lists */
export interface ListsResponse {
  lists: ListSummary[];
  invites: ListInviteReceived[];
}

/** An invite still pending, as its owner sees it: what was typed, nothing about the account. */
export interface ListInviteSent {
  id: string;
  username: string;
  expiresAt: string;
}

/** GET /api/lists/:id, POST /api/lists, PATCH /api/lists/:id */
export interface ListDetail {
  id: string;
  name: string;
  isOwner: boolean;
  members: ListMember[];
  /** The caller's own switch. */
  shareOpinions: boolean;
  placeCount: number;
  /** Only for the owner, otherwise null. */
  invites: ListInviteSent[] | null;
  /** Only for the owner: when the current invite link stops working; null without a link. */
  linkExpiresAt: string | null;
}

export interface ListOpinionSummary {
  userId: string;
  /** Average of that person's visits, 0.5-5. */
  rating: number;
  visitCount: number;
}

export interface ListPlaceBase {
  id: string;
  name: string;
  /** A common macro-category or subcategory. */
  categoryId: string;
  address: string | null;
  city: string | null;
  mapUrl: string | null;
  phone: string | null;
  website: string | null;
  coords: { lat: number; lng: number } | null;
  /** Still there after that person leaves the list; null once their account is gone from the server. */
  addedBy: ListPerson | null;
  createdAt: string;
  updatedAt: string;
  isNew: boolean;
  /** At least one visit among the opinions the caller can see. */
  tried: boolean;
  /** The caller's own place for this row (never one in the trash). */
  myPlaceId: string | null;
}

export interface ListPlaceDto extends ListPlaceBase {
  opinions: ListOpinionSummary[];
}

/** GET /api/lists/:id/places: newest first. The counts are those of the whole list. */
export interface ListPlacesResponse {
  items: ListPlaceDto[];
  counts: { tried: number; toTry: number };
}

export interface ListOpinionVisit {
  id: string;
  visitedOn: string | null;
  rating: number;
  review: string | null;
  /** URLs under /api/lists/:id/photos/. */
  photos: PhotoDto[];
}

export interface ListOpinion {
  person: ListPerson;
  rating: number;
  /** Newest first. */
  visits: ListOpinionVisit[];
}

/** GET, POST and PUT of one place of a list. */
export interface ListPlaceDetail extends ListPlaceBase {
  /** The caller's own first. */
  opinions: ListOpinion[];
  /** An own place with the same name and city, to link; null when one is already linked. */
  suggestion: { placeId: string; name: string; city: string | null } | null;
}

/** POST /api/lists/:id/places/from-own: how the places sent went. */
export interface ListAddOwnResponse {
  added: number;
  linked: number;
  alreadyThere: number;
}

/** GET /api/lists/:id/own-places: of the caller's places, which are in the list and which would be linked. */
export interface ListOwnPlacesResponse {
  inList: string[];
  matching: string[];
}

/** POST /api/lists/:id/places/:placeId/save */
export interface ListSaveResponse {
  placeId: string;
}

/** POST /api/lists/:id/places/:placeId/visit */
export interface ListVisitResponse {
  placeId: string;
  visitId: string;
}

/** POST /api/lists/:id/invites. `sent` says nothing about whether the account exists. */
export type ListInviteResponse = { status: 'sent'; invite: ListInviteSent } | { status: 'already_member' };

/** POST /api/lists/:id/link */
export interface ListLinkResponse {
  token: string;
  expiresAt: string;
}

/** POST /api/lists/link/preview */
export interface ListLinkPreview {
  name: string;
  from: ListPerson;
  memberCount: number;
  placeCount: number;
  /** Set when the caller is already in. */
  listId: string | null;
}

/** POST /api/lists/link/join, POST /api/lists/invites/:inviteId/accept */
export interface ListJoinResponse {
  listId: string;
}
