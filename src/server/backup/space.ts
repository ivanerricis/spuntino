import { statfs } from 'node:fs/promises';
import { sql } from 'drizzle-orm';
import { placePhotos, placeVisits } from '../db/schema';
import type { BackupContext } from './context';
import { BackupError } from './tools';

/** Left for the database dump and for everything else on the disk: PostgreSQL stops when it is full. */
const RESERVE_BYTES = 50_000_000;

/** Bytes this process may still write in the backup folder; null on file systems that do not say. */
async function freeBytes(ctx: BackupContext): Promise<number | null> {
  if (ctx.deps.freeBytes) return ctx.deps.freeBytes();
  try {
    const fs = await statfs(ctx.deps.backupDir);
    return Number(fs.bavail) * Number(fs.bsize);
  } catch {
    return null;
  }
}

/**
 * Free space, and whether it is certainly too little for a backup. The archive holds every photo and receipt as it
 * is, so their size is a safe minimum; the last backup is not, because photos may have been deleted since.
 */
export async function backupSpace(ctx: BackupContext): Promise<{ freeBytes: number | null; low: boolean }> {
  const free = await freeBytes(ctx);
  if (free === null) return { freeBytes: null, low: false };
  const [photos] = await ctx.deps.db
    .select({ bytes: sql<string>`coalesce(sum(${placePhotos.sizeBytes}), 0)` })
    .from(placePhotos);
  const [receipts] = await ctx.deps.db
    .select({ bytes: sql<string>`coalesce(sum(${placeVisits.receiptSize}), 0)` })
    .from(placeVisits);
  return { freeBytes: free, low: free < Number(photos!.bytes) + Number(receipts!.bytes) + RESERVE_BYTES };
}

/** Refuses at once instead of filling the disk the database is on. */
export async function assertBackupSpace(ctx: BackupContext): Promise<void> {
  const { freeBytes: free, low } = await backupSpace(ctx);
  if (low) throw new BackupError('disk_full', `solo ${free} byte liberi`);
}

/** For unpacking a backup of `sizeBytes`: its content takes about as much. */
export async function assertUnpackSpace(ctx: BackupContext, sizeBytes: number): Promise<void> {
  const free = await freeBytes(ctx);
  if (free !== null && free < sizeBytes + RESERVE_BYTES) throw new BackupError('disk_full', `solo ${free} byte liberi`);
}
