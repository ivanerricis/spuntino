import { z } from 'zod';

/**
 * Update from the admin panel (docs/analisi.md §11.5). The app never updates itself: it leaves a request that a
 * root systemd unit picks up (deploy/spuntino-update.path), which runs update.sh for the latest published release.
 */

/** Outcome written by deploy/update-runner.sh; "interrupted" when a run never finished (e.g. a reboot). */
export type UpdateRunState = 'running' | 'succeeded' | 'up_to_date' | 'failed' | 'interrupted';

export interface UpdateRunStatus {
  state: UpdateRunState;
  /** Versions like v1.2.0; null when unknown. */
  from: string | null;
  to: string | null;
  startedAt: string;
  finishedAt: string | null;
  exitCode: number | null;
}

export interface UpdateSettingsDto {
  enabled: boolean;
  frequency: 'daily' | 'weekly';
  /** HH:MM, server local time. */
  timeLocal: string;
  /** 1 = Monday … 7 = Sunday; only for weekly. */
  weekday: number | null;
}

export interface UpdateOverview {
  /** Running version, without the "v". */
  currentVersion: string;
  /** Newer published release, from the daily check; null when none or when the check is off. */
  available: { version: string; url: string } | null;
  /** False when UPDATE_CHECK_REPO is off: nothing to compare with, scheduled updates do nothing. */
  checkEnabled: boolean;
  /** The root unit is installed (install.sh or update.sh of 1.2+): otherwise the panel shows the command. */
  runnerInstalled: boolean;
  /** A request is waiting for the root unit. */
  pending: boolean;
  /** When the last request was made, if it expired with nobody picking it up (updater unit off or broken). */
  notPickedUp: string | null;
  /** Last run, as written by the root unit. */
  status: UpdateRunStatus | null;
  /** Last lines of update.sh's output for that run. */
  log: string | null;
  settings: UpdateSettingsDto;
  /** Server time zone, for the schedule's HH:MM. */
  timeZone: string;
  /** ISO time of the next scheduled check, or null when disabled. */
  nextRunAt: string | null;
}

const time = z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/, 'admin.errors.backup_time');

export const updateSettingsRequest = z
  .strictObject({
    enabled: z.boolean(),
    frequency: z.enum(['daily', 'weekly']),
    timeLocal: time,
    weekday: z.number().int().min(1).max(7).nullable(),
  })
  .refine((s) => s.frequency === 'daily' || s.weekday !== null, {
    path: ['weekday'],
    message: 'auth.errors.required',
  });
export type UpdateSettingsRequest = z.infer<typeof updateSettingsRequest>;
