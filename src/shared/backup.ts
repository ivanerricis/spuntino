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
  'unknown',
] as const;
export type BackupErrorCode = (typeof BACKUP_ERROR_CODES)[number];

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
  /** The file is still on disk: it can be downloaded and restored. */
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
  running: boolean;
  runs: BackupRunDto[];
}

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
