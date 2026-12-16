import { z } from 'zod';

/** Typed in the restore dialog; the API checks it too. Not translated on purpose: same word in every language. */
export const RESTORE_CONFIRM_WORD = 'RIPRISTINA';
export const BACKUP_KEEP_DEFAULT = 14;
export const BACKUP_HISTORY_LIMIT = 50;

export const BACKUP_TRIGGERS = ['manual', 'scheduled', 'pre_restore', 'pre_update'] as const;
export type BackupTrigger = (typeof BACKUP_TRIGGERS)[number];
export type BackupStatus = 'running' | 'success' | 'failed';

/** Classified failure, shown as a translated sentence (admin.backup.errors.<code>). */
export const BACKUP_ERROR_CODES = [
  'busy',
  'tool_missing',
  'database',
  'encrypt',
  'archive',
  'verify_failed',
  'disk_full',
  'permission',
  'not_found',
  'checksum',
  'invalid_archive',
  'schema_newer',
  'interrupted',
  'timeout',
  // SMB/NAS destinations
  'network',
  'smb_auth',
  'smb_share',
  'smb_path',
  'unknown',
] as const;
export type BackupErrorCode = (typeof BACKUP_ERROR_CODES)[number];

export interface BackupCopyDto {
  destinationId: string;
  destinationName: string;
  status: BackupStatus;
  errorCode: BackupErrorCode | null;
}

/** An SMB/NAS destination. The password never leaves the server: only whether one is stored. */
export interface BackupDestinationDto {
  id: string;
  name: string;
  host: string;
  share: string;
  /** Folder inside the share, with "/" between the parts; "" = the root of the share. */
  path: string;
  domain: string;
  username: string;
  passwordSet: boolean;
  enabled: boolean;
  lastTestAt: string | null;
  lastTestOk: boolean | null;
  lastTestError: BackupErrorCode | null;
}

export interface BackupRunDto {
  id: string;
  trigger: BackupTrigger;
  status: BackupStatus;
  startedAt: string;
  finishedAt: string | null;
  fileName: string | null;
  sizeBytes: number | null;
  appVersion: string;
  errorCode: BackupErrorCode | null;
  /** The file is still in the local folder. */
  local: boolean;
  /** Copies on the SMB/NAS destinations. */
  copies: BackupCopyDto[];
  /** It can be downloaded and restored: the local file or a verified copy on an active NAS exists. */
  available: boolean;
}

export interface BackupSettingsDto {
  enabled: boolean;
  frequency: 'daily' | 'weekly';
  /** HH:MM, server local time. */
  timeLocal: string;
  /** 1 = Monday … 7 = Sunday; only for weekly. */
  weekday: number | null;
  keepLast: number;
}

export interface BackupOverview {
  settings: BackupSettingsDto;
  /** ISO time of the next scheduled backup, or null when disabled. */
  nextRunAt: string | null;
  /** IANA time zone of the server, so the time field is unambiguous. */
  timeZone: string;
  destination: { path: string; freeBytes: number | null };
  destinations: BackupDestinationDto[];
  running: boolean;
  runs: BackupRunDto[];
}

// ─── SMB/NAS destination form ─────────────────────────────────────────────────
// Strict allowlists: these values end up in smbclient's arguments and command string (where ";" separates
// commands and "!" runs a shell), so nothing outside them is accepted. No value may start with "-".
const SMB_HOST = /^(?:[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?|[0-9A-Fa-f:]{2,39})$/;
const SMB_SHARE = /^[A-Za-z0-9][A-Za-z0-9 _.$-]{0,79}$/;
const SMB_PATH_PART = /^[A-Za-z0-9][A-Za-z0-9 _.-]{0,63}$/;
const SMB_DOMAIN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const SMB_USER = /^[A-Za-z0-9][A-Za-z0-9._@-]{0,119}$/;
export const SMB_PASSWORD_MAX = 256;

/** "/backup/spuntino/" → "backup/spuntino"; null when a part is not allowed. */
export function normalizeSmbPath(raw: string): string | null {
  const parts = raw
    .replace(/\\/g, '/')
    .split('/')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.some((p) => !SMB_PATH_PART.test(p))) return null;
  const path = parts.join('/');
  return path.length <= 255 ? path : null;
}

const smbConnection = {
  host: z.string().trim().regex(SMB_HOST, 'admin.errors.smb_host'),
  share: z.string().trim().regex(SMB_SHARE, 'admin.errors.smb_share'),
  path: z
    .string()
    .max(300, 'admin.errors.smb_path')
    .refine((p) => normalizeSmbPath(p) !== null, 'admin.errors.smb_path')
    .transform((p) => normalizeSmbPath(p)!),
  domain: z
    .string()
    .trim()
    .refine((d) => d === '' || SMB_DOMAIN.test(d), 'admin.errors.smb_domain'),
  username: z.string().trim().regex(SMB_USER, 'admin.errors.smb_username'),
  /** Omitted or null on edit = keep the stored one. Never a newline: the credentials file is line based. */
  password: z
    .string()
    .min(1, 'admin.errors.smb_password')
    .max(SMB_PASSWORD_MAX, 'admin.errors.smb_password')
    .refine((p) => !/[\r\n\0]/.test(p), 'admin.errors.smb_password')
    .nullish(),
};

export const backupDestinationRequest = z.object({
  name: z.string().trim().min(1, 'auth.errors.required').max(60, 'admin.errors.smb_name'),
  enabled: z.boolean(),
  ...smbConnection,
});
export type BackupDestinationRequest = z.input<typeof backupDestinationRequest>;

/** "Testa connessione" on the form, saved or not. With an id and no password the stored one is used. */
export const backupDestinationTestRequest = z.object({
  destinationId: z.uuid().nullish(),
  ...smbConnection,
});
export type BackupDestinationTestRequest = z.input<typeof backupDestinationTestRequest>;

const time = z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/, 'admin.errors.backup_time');

export const backupSettingsRequest = z
  .object({
    enabled: z.boolean(),
    frequency: z.enum(['daily', 'weekly']),
    timeLocal: time,
    weekday: z.number().int().min(1).max(7).nullable(),
    keepLast: z.number().int().min(1, 'admin.errors.backup_keep').max(365, 'admin.errors.backup_keep'),
  })
  .refine((s) => s.frequency === 'daily' || s.weekday !== null, {
    path: ['weekday'],
    message: 'auth.errors.required',
  });
export type BackupSettingsRequest = z.infer<typeof backupSettingsRequest>;

export const restoreRequest = z.object({
  confirm: z.literal(RESTORE_CONFIRM_WORD, { error: 'admin.errors.confirm_word' }),
});

/** Public (no session): during a restore every session is revoked, so the page polls this. */
export interface RestoreStatus {
  status: 'running' | 'success' | 'failed';
  errorCode: BackupErrorCode | null;
  /**
   * The restore transaction was committed: on a failure the database already holds the backup (a later step
   * failed), so "nothing changed" would be wrong. The pre_restore safety copy brings back the previous state.
   */
  committed: boolean;
}
