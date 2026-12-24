import type { Dirent, Stats } from 'node:fs';
import { lstat, mkdir, readdir, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { eq, isNotNull, or } from 'drizzle-orm';
import type { Logger } from 'pino';
import { LOCK_SQL, PREVIOUS_UPLOADS, RESTORE_STAGING } from '../backup/lock';
import type { Database } from '../db/client';
import { appSettings, placePhotos, placeVisits, users } from '../db/schema';
import { avatarFile, placePhotoFiles, ratingImageFile, receiptFiles } from './storage';

/**
 * Files under the uploads folder that the database no longer knows (a deletion that failed, a crash between
 * the file and its row). They are moved to a folder next to uploads, so they stay out of the backups, and
 * deleted 7 days later: the days start when the file is found, and a mistake can be undone meanwhile.
 * These are people's photos, so anything doubtful is left where it is.
 */

/** Younger files may belong to an upload whose row is not written yet. */
const MIN_AGE_MS = 24 * 60 * 60 * 1000;
const KEEP_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;
/** More unknown files than this, and more than half of all of them: the database or the folder is wrong. */
const SUSPICIOUS_COUNT = 20;

export const quarantineDir = (uploadsDir: string) => `${path.resolve(uploadsDir)}-orphans`;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** Only names this app writes (media/storage.ts, temporary ones included): everything else is not ours. */
const FOLDERS: Array<[string, RegExp]> = [
  ['places', /^(receipt-)?[0-9a-f]{32}(\.thumb)?\.webp(\.[0-9a-f]{12}\.tmp)?$/],
  ['avatars', /^(rating-)?[0-9a-f]{32}\.webp(\.[0-9a-f]{12}\.tmp)?$/],
];

export type SweepLogger = Pick<Logger, 'info' | 'warn'>;

/** A folder that is not there has no entries. Links are neither folders nor files here: never followed. */
async function entries(dir: string): Promise<Dirent[]> {
  return readdir(dir, { withFileTypes: true }).catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return [];
    throw err;
  });
}

async function listFiles(uploadsDir: string): Promise<string[]> {
  const files: string[] = [];
  const top = await entries(uploadsDir);
  for (const [folder, pattern] of FOLDERS) {
    if (!top.some((e) => e.name === folder && e.isDirectory())) continue;
    for (const owner of await entries(path.join(uploadsDir, folder))) {
      if (!owner.isDirectory() || !UUID.test(owner.name)) continue;
      const dir = path.join(uploadsDir, folder, owner.name);
      for (const file of await entries(dir))
        if (file.isFile() && pattern.test(file.name)) files.push(path.join(dir, file.name));
    }
  }
  return files;
}

/** Every file the database refers to. Trashed places and accounts waiting for deletion are included. */
async function knownFiles(db: Pick<Database, 'select'>, uploadsDir: string): Promise<Set<string>> {
  const known = new Set<string>();
  const photos = await db.select({ placeId: placePhotos.placeId, key: placePhotos.fileKey }).from(placePhotos);
  for (const p of photos) {
    const f = placePhotoFiles(uploadsDir, p.placeId, p.key);
    known.add(f.full).add(f.thumb);
  }
  const receipts = await db
    .select({ placeId: placeVisits.placeId, key: placeVisits.receiptKey })
    .from(placeVisits)
    .where(isNotNull(placeVisits.receiptKey));
  for (const r of receipts) {
    const f = receiptFiles(uploadsDir, r.placeId, r.key!);
    known.add(f.full).add(f.thumb);
  }
  const people = await db
    .select({ id: users.id, kind: users.avatarKind, avatar: users.avatarKey, rating: users.ratingImageKey })
    .from(users)
    .where(or(eq(users.avatarKind, 'photo'), isNotNull(users.ratingImageKey)));
  for (const u of people) {
    if (u.kind === 'photo' && u.avatar) known.add(avatarFile(uploadsDir, u.id, u.avatar));
    if (u.rating) known.add(ratingImageFile(uploadsDir, u.id, u.rating));
  }
  return known;
}

/** Deletes the quarantine folders of days that ended more than KEEP_DAYS ago. */
async function purgeQuarantine(root: string, now: Date, logger: SweepLogger): Promise<void> {
  for (const e of await entries(root)) {
    if (!e.isDirectory() || !/^\d{4}-\d{2}-\d{2}$/.test(e.name)) continue;
    const end = Date.parse(`${e.name}T00:00:00Z`) + DAY_MS;
    // NaN (not a date) compares false: left alone.
    if (!(now.getTime() - end >= KEEP_DAYS * DAY_MS)) continue;
    await rm(path.join(root, e.name), { recursive: true, force: true });
    logger.info({ day: e.name }, 'file non più collegati eliminati dopo 7 giorni');
  }
}

async function sweep(
  db: Pick<Database, 'select'>,
  uploadsDir: string,
  now: Date,
  logger: SweepLogger,
): Promise<number> {
  const parent = path.dirname(uploadsDir);
  const previous = `${path.basename(uploadsDir)}${PREVIOUS_UPLOADS}`;
  if ((await entries(parent)).some((e) => e.name.startsWith(previous) || e.name.startsWith(RESTORE_STAGING))) {
    logger.warn({}, 'resti di un ripristino accanto alle foto: i file non collegati restano dove sono');
    return 0;
  }
  // The files first, then the database: a photo saved in between is not in the list.
  const files = await listFiles(uploadsDir);
  const known = await knownFiles(db, uploadsDir);
  const orphans: string[] = [];
  let matched = 0;
  for (const file of files) {
    if (known.has(file)) {
      matched++;
      continue;
    }
    const info: Stats | null = await lstat(file).catch(() => null);
    if (info && now.getTime() - info.mtimeMs > MIN_AGE_MS) orphans.push(file);
  }
  const suspicious =
    orphans.length > 0 && (matched === 0 || (orphans.length > SUSPICIOUS_COUNT && orphans.length * 2 > files.length));
  if (suspicious) {
    logger.warn(
      { unknown: orphans.length, files: files.length },
      'troppi file non collegati al database: nessuno spostato. Controlla che database e UPLOADS_DIR siano quelli giusti',
    );
    return 0;
  }
  const root = quarantineDir(uploadsDir);
  await purgeQuarantine(root, now, logger);
  const target = path.join(root, now.toISOString().slice(0, 10));
  let moved = 0;
  let failed: unknown;
  for (const file of orphans) {
    const to = path.join(target, path.relative(uploadsDir, file));
    try {
      await mkdir(path.dirname(to), { recursive: true });
    } catch (err) {
      failed = err;
      continue;
    }
    try {
      // Same file system or nothing: a copy followed by a delete could lose the photo halfway.
      await rename(file, to);
      moved++;
    } catch (err) {
      // Gone in the meantime: deleted by its owner.
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') failed = err;
    }
  }
  if (failed) logger.warn({ err: failed, left: orphans.length - moved }, 'file non collegati non spostati');
  if (moved > 0) logger.info({ moved, folder: target }, 'file non collegati al database spostati');
  return moved;
}

/**
 * One pass, under the lock of backups and restores so that none of them runs meanwhile; skipped when one does,
 * or while the app is in maintenance. Returns how many files were moved.
 */
export async function sweepOrphanFiles(
  db: Database,
  uploadsDir: string,
  now: Date,
  logger: SweepLogger,
): Promise<number> {
  return db.transaction(async (tx) => {
    const rows = (await tx.execute(LOCK_SQL)) as unknown as Array<{ ok: boolean }>;
    if (!rows[0]?.ok) return 0;
    const [app] = await tx
      .select({ since: appSettings.maintenanceSince })
      .from(appSettings)
      .where(eq(appSettings.id, 1));
    if (app?.since) return 0;
    return sweep(tx, path.resolve(uploadsDir), now, logger);
  });
}
