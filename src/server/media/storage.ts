import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Logger } from 'pino';

export type WarnLogger = Pick<Logger, 'warn'>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEY = /^[0-9a-f]{32}$/;

/** Random 128-bit hex: the only thing that ever becomes part of a file name. */
export const newFileKey = () => randomBytes(16).toString('hex');

function safe(id: string, key?: string): void {
  if (!UUID.test(id) || (key !== undefined && !KEY.test(key))) throw new Error('invalid storage path component');
}

export interface PhotoFiles {
  full: string;
  thumb: string;
}

export function placePhotoFiles(uploadsDir: string, placeId: string, key: string): PhotoFiles {
  safe(placeId, key);
  const dir = path.join(uploadsDir, 'places', placeId);
  return { full: path.join(dir, `${key}.webp`), thumb: path.join(dir, `${key}.thumb.webp`) };
}

/** Receipt files live next to the photos of the place, so removePlaceFiles() deletes them too. */
export function receiptFiles(uploadsDir: string, placeId: string, key: string): PhotoFiles {
  safe(placeId, key);
  const dir = path.join(uploadsDir, 'places', placeId);
  return { full: path.join(dir, `receipt-${key}.webp`), thumb: path.join(dir, `receipt-${key}.thumb.webp`) };
}

export function avatarFile(uploadsDir: string, userId: string, key: string): string {
  safe(userId, key);
  return path.join(uploadsDir, 'avatars', userId, `${key}.webp`);
}

export function ratingImageFile(uploadsDir: string, userId: string, key: string): string {
  safe(userId, key);
  return path.join(uploadsDir, 'avatars', userId, `rating-${key}.webp`);
}

/** Writes to a temp file in the same directory, then renames: readers never see a partial file. */
export async function writeFileAtomic(file: string, data: Buffer): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    await writeFile(tmp, data, { flag: 'wx' });
    await rename(tmp, file);
  } catch (err) {
    await rm(tmp, { force: true });
    throw err;
  }
}

/**
 * Best effort: a missing file is fine, and a failure must never fail the request that already committed. It is
 * logged: what stays behind is moved away later by the maintenance (media/orphans.ts).
 */
export async function removeFiles(logger: WarnLogger, files: string[]): Promise<void> {
  await Promise.all(
    files.map((f) => rm(f, { force: true }).catch((err: unknown) => logger.warn({ err }, 'file non rimosso'))),
  );
}

/** Deletes every file of a place (photos and thumbnails). Call it only after the DB rows are gone. */
export async function removePlaceFiles(logger: WarnLogger, uploadsDir: string, placeId: string): Promise<void> {
  safe(placeId);
  await rm(path.join(uploadsDir, 'places', placeId), { recursive: true, force: true }).catch((err: unknown) =>
    logger.warn({ err }, 'file del luogo non rimossi'),
  );
}

/** Deletes every avatar and rating-image file of a user (used when the account is deleted). */
export async function removeUserFiles(logger: WarnLogger, uploadsDir: string, userId: string): Promise<void> {
  safe(userId);
  await rm(path.join(uploadsDir, 'avatars', userId), { recursive: true, force: true }).catch((err: unknown) =>
    logger.warn({ err }, 'file del profilo non rimossi'),
  );
}

export const IMAGE_HEADERS = {
  'Content-Type': 'image/webp',
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'private, max-age=31536000, immutable',
} as const;

/** Serves a stored WebP; null when the file is missing. */
export async function readImage(file: string): Promise<Buffer | null> {
  try {
    return await readFile(file);
  } catch {
    return null;
  }
}
