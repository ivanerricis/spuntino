import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { BackupSettingsDto } from '@shared/backup';
import { findMigrationsDir } from '../db/migrate';

type Schedule = Pick<BackupSettingsDto, 'frequency' | 'timeLocal' | 'weekday'>;

/** ISO weekday of a local date: 1 = Monday … 7 = Sunday. */
const isoWeekday = (d: Date) => ((d.getDay() + 6) % 7) + 1;

function atTime(base: Date, timeLocal: string): Date {
  const [h, m] = timeLocal.split(':').map(Number) as [number, number];
  const d = new Date(base);
  d.setHours(h, m, 0, 0);
  return d;
}

/** Most recent scheduled moment at or before `now`, in the server's local time (DST-safe via setDate). */
export function previousSlot(s: Schedule, now: Date): Date {
  const slot = atTime(now, s.timeLocal);
  if (s.frequency === 'daily') {
    if (slot > now) slot.setDate(slot.getDate() - 1);
    return slot;
  }
  slot.setDate(slot.getDate() - ((isoWeekday(slot) - (s.weekday ?? 1) + 7) % 7));
  if (slot > now) slot.setDate(slot.getDate() - 7);
  return slot;
}

/** First scheduled moment strictly after `now`. */
export function nextSlot(s: Schedule, now: Date): Date {
  const slot = atTime(now, s.timeLocal);
  if (s.frequency === 'daily') {
    if (slot <= now) slot.setDate(slot.getDate() + 1);
    return slot;
  }
  slot.setDate(slot.getDate() + (((s.weekday ?? 1) - isoWeekday(slot) + 7) % 7));
  if (slot <= now) slot.setDate(slot.getDate() + 7);
  return slot;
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
