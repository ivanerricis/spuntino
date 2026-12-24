import { z } from 'zod';
import { usernameSchema, emailSchema } from './auth';
import type { PlaceStatus } from './places';

/** Contracts of the administration area (docs/analisi.md §7): users, audit log, maps, summary. */

export const USER_ROLES = ['user', 'admin'] as const;
export type UserRole = (typeof USER_ROLES)[number];
export const USER_STATUSES = ['active', 'disabled', 'pending_deletion'] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

/** Days between a deletion request and the permanent purge; cancellable meanwhile. */
export const ACCOUNT_DELETION_DAYS = 30;

export interface AdminUserDto {
  id: string;
  username: string;
  role: UserRole;
  status: UserStatus;
  displayName: string | null;
  has2fa: boolean;
  email: string | null;
  emailVerified: boolean;
  /** Still on the temporary password set by an admin. */
  mustChangePassword: boolean;
  /** The temporary password is past its date: sign-in refuses it, a new one is needed. */
  temporaryPasswordExpired: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  /** Only while status = pending_deletion: when the account is purged. */
  purgeAfter: string | null;
  /** Places not in the trash. */
  places: number;
  /** Photos and receipts, the trash included. */
  storageUsedBytes: number;
  /** Null: no limit. */
  storageLimitMb: number | null;
  /** The admin looking at the list: the actions that would lock them out are not offered. */
  isSelf: boolean;
}

export const adminUserListQuery = z.strictObject({
  q: z.string().trim().max(32).optional(),
  status: z.enum(USER_STATUSES).optional(),
});
export type AdminUserListQuery = z.input<typeof adminUserListQuery>;

export interface AdminUserList {
  items: AdminUserDto[];
}

export const createUserRequest = z.strictObject({
  username: usernameSchema,
  role: z.enum(USER_ROLES),
  /** Optional: saved unverified; without it the user adds one at first access (add_email step). */
  email: emailSchema.nullable().optional(),
});
export type CreateUserRequest = z.input<typeof createUserRequest>;

/** POST /admin/users and POST /admin/users/:id/reset-password: the password is shown once, never stored in clear. */
export interface TemporaryPasswordResponse {
  user: AdminUserDto;
  temporaryPassword: string;
}

export const updateUserRequest = z
  .strictObject({
    role: z.enum(USER_ROLES).optional(),
    /** Only active ↔ disabled here; deletion has its own endpoints. */
    status: z.enum(['active', 'disabled']).optional(),
  })
  .refine((v) => v.role !== undefined || v.status !== undefined, { message: 'auth.errors.required' });
export type UpdateUserRequest = z.input<typeof updateUserRequest>;

/** PUT /admin/users/:id/storage-limit: megabytes for photos and receipts, null for no limit. */
export const STORAGE_LIMIT_MAX_MB = 1_000_000;
export const storageLimitRequest = z.strictObject({
  limitMb: z
    .int('admin.errors.storage_limit')
    .min(1, 'admin.errors.storage_limit')
    .max(STORAGE_LIMIT_MAX_MB, 'admin.errors.storage_limit')
    .nullable(),
});

export const REASON_MIN = 5;
export const REASON_MAX = 200;
export const reset2faRequest = z.strictObject({
  reason: z.string().trim().min(REASON_MIN, 'admin.errors.reason_short').max(REASON_MAX),
});

/** Read-only view of a user's place (admin, audited). */
export interface AdminPlaceDto {
  id: string;
  name: string;
  /** i18n key for built-in categories, else the stored name. */
  categoryKey: string | null;
  categoryName: string | null;
  categoryNameEn: string | null;
  status: PlaceStatus;
  rating: number | null;
  city: string | null;
  address: string | null;
  review: string | null;
  visitedOn: string | null;
  photos: number;
  createdAt: string;
}

export interface AdminUserPlaces {
  user: AdminUserDto;
  items: AdminPlaceDto[];
}

// ─── Audit log ──────────────────────────────────────────────────────────────
export const AUDIT_PAGE_SIZE = 50;

export const auditQuery = z.strictObject({
  /** Exact action or a prefix ending in "." (e.g. "auth."). */
  action: z
    .string()
    .trim()
    .regex(/^[a-z0-9_.]{1,60}$/)
    .optional(),
  /** Username of the actor or of the target user. */
  user: z.string().trim().toLowerCase().max(32).optional(),
  result: z.enum(['ok', 'denied', 'error']).optional(),
  /** Opaque cursor from the previous page. */
  before: z.string().max(80).optional(),
});
export type AuditQuery = z.input<typeof auditQuery>;

export interface AuditEntryDto {
  id: string;
  at: string;
  actor: { id: string; username: string } | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  /** Username when the target is a user that still exists. */
  targetLabel: string | null;
  ipPrefix: string | null;
  result: 'ok' | 'denied' | 'error';
  metadata: Record<string, unknown> | null;
}

export interface AuditPage {
  items: AuditEntryDto[];
  nextCursor: string | null;
}

// ─── Maps ───────────────────────────────────────────────────────────────────
/** OpenStreetMap, the default of a new instance (same values as the app_settings column defaults). */
export const MAP_DEFAULTS = {
  tileUrl: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
  attribution: '© OpenStreetMap contributors',
  geocoderUrl: 'https://nominatim.openstreetmap.org',
  suggestUrl: 'https://photon.komoot.io',
} as const;

const httpsUrl = z
  .string()
  .trim()
  .max(300)
  .refine((v) => {
    try {
      return new URL(v.replace(/\{[a-z]\}/g, 'x')).protocol === 'https:';
    } catch {
      return false;
    }
  }, 'admin.errors.https_required');

export const mapSettingsRequest = z.strictObject({
  tileUrl: httpsUrl.refine((v) => ['{z}', '{x}', '{y}'].every((p) => v.includes(p)), 'admin.errors.tile_placeholders'),
  attribution: z.string().trim().min(1, 'auth.errors.required').max(300),
  geocoderUrl: httpsUrl,
  /** Empty turns off the results while typing; searching with the button keeps working. */
  suggestUrl: z.union([z.literal(''), httpsUrl]),
  geocodingEnabled: z.boolean(),
});
export type MapSettingsRequest = z.input<typeof mapSettingsRequest>;
export type MapSettingsDto = z.output<typeof mapSettingsRequest>;

// ─── Summary ────────────────────────────────────────────────────────────────
export interface AdminSummary {
  users: { active: number; disabled: number; pendingDeletion: number; admins: number; without2fa: number };
  places: { total: number; visited: number; trashed: number };
  photos: { count: number; bytes: number };
  /** Denied logins and re-authentications in the last 24 hours. */
  failedLogins24h: number;
  auditEntries: number;
  /** Latest finished backup (success or failure), or null when none was ever made. */
  /** copy_failed: the backup worked but its copy on a NAS did not. */
  lastBackup: { status: 'success' | 'failed' | 'copy_failed'; at: string } | null;
  /** A newer published release (daily check of UPDATE_CHECK_REPO), or null. */
  update: { version: string; url: string } | null;
}

// ─── The user's own account ─────────────────────────────────────────────────
/** Typed confirmation: the user's own username. */
export const deleteAccountRequest = z.strictObject({ username: z.string().trim().toLowerCase().max(32) });
