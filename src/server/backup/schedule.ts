import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { BackupSettingsDto, BackupStatus, BackupTrigger } from '@shared/backup';
import { findMigrationsDir } from '../db/migrate';

type Schedule = Pick<BackupSettingsDto, 'frequency' | 'timeLocal' | 'weekday'>;

/** ISO weekday of a local date: 1 = Monday … 7 = Sunday. */
const isoWeekday = (d: Date) => ((d.getDay() + 6) % 7) + 1;

/**
 * The scheduled time `days` after the day of `base`. The day comes first and the time is set on it: moving a
 * date that already has the time would keep the hour a clock change pushed it to (02:30 → 03:30), and a
 * second backup would start.
 */
function slotOn(base: Date, days: number, timeLocal: string): Date {
  const [h, m] = timeLocal.split(':').map(Number) as [number, number];
  return new Date(base.getFullYear(), base.getMonth(), base.getDate() + days, h, m);
}

/** Most recent scheduled moment at or before `now`, in the server's local time. */
export function previousSlot(s: Schedule, now: Date): Date {
  const daily = s.frequency === 'daily';
  const back = daily ? 0 : (isoWeekday(now) - (s.weekday ?? 1) + 7) % 7;
  const slot = slotOn(now, -back, s.timeLocal);
  return slot > now ? slotOn(now, -back - (daily ? 1 : 7), s.timeLocal) : slot;
}

/** First scheduled moment strictly after `now`. */
export function nextSlot(s: Schedule, now: Date): Date {
  const daily = s.frequency === 'daily';
  const ahead = daily ? 0 : ((s.weekday ?? 1) - isoWeekday(now) + 7) % 7;
  const slot = slotOn(now, ahead, s.timeLocal);
  return slot <= now ? slotOn(now, ahead + (daily ? 1 : 7), s.timeLocal) : slot;
}

/**
 * A scheduled backup is due when the latest slot came after the settings were last saved (so enabling at 10:00
 * with a 03:30 schedule does not start one at once) and no scheduled backup has started since that slot.
 * A slot missed while the server was down is caught up once, at the next check.
 */
export function isDue(
  s: Schedule & { enabled: boolean },
  opts: { now: Date; settingsUpdatedAt: Date; lastScheduledStart: Date | null },
): boolean {
  if (!s.enabled) return false;
  const slot = previousSlot(s, opts.now);
  if (slot < opts.settingsUpdatedAt) return false;
  return opts.lastScheduledStart === null || opts.lastScheduledStart < slot;
}

/** A failed scheduled backup is tried again after these minutes, then left to the next slot. */
const RETRY_AFTER_MINUTES = [15, 60];
export const SCHEDULED_ATTEMPTS = RETRY_AFTER_MINUTES.length + 1;

/**
 * Number of the attempt to make now, given the runs since the latest slot, or null when there is nothing to try
 * again: no attempt yet (that is isDue's job), all used up, too early, or a good backup of any other kind exists.
 */
export function retryAttempt(
  runs: Array<{ trigger: BackupTrigger; status: BackupStatus; finishedAt: Date | null }>,
  now: Date,
): number | null {
  // The safety copy of a restore holds what was there before it: not the backup of today.
  if (runs.some((r) => r.status === 'success' && r.trigger !== 'pre_restore')) return null;
  const tries = runs.filter((r) => r.trigger === 'scheduled');
  if (tries.length === 0 || tries.length >= SCHEDULED_ATTEMPTS) return null;
  if (tries.some((r) => r.finishedAt === null)) return null;
  const last = Math.max(...tries.map((r) => r.finishedAt!.getTime()));
  return now.getTime() >= last + RETRY_AFTER_MINUTES[tries.length - 1]! * 60_000 ? tries.length + 1 : null;
}

/** Tag of the newest migration this release ships, e.g. 0004_rating_image. */
export function latestSchemaVersion(migrationsDir: string = findMigrationsDir()): string {
  const journal = JSON.parse(readFileSync(path.join(migrationsDir, 'meta', '_journal.json'), 'utf8')) as {
    entries: Array<{ idx: number; tag: string }>;
  };
  const last = journal.entries.reduce((a, b) => (b.idx > a.idx ? b : a));
  return last.tag;
}

/** Order of two migration tags by their numeric prefix: <0 older, 0 same, >0 newer. */
export function compareSchemaVersions(a: string, b: string): number {
  return Number.parseInt(a.slice(0, 4), 10) - Number.parseInt(b.slice(0, 4), 10);
}
