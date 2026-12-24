import path from 'node:path';
import type { BackupTrigger } from '@shared/backup';
import { ARCHIVE_EXT } from './archive';
import type { BackupContext } from './context';
import { BackupError } from './tools';

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

/** spuntino-20261215-033000-scheduled.tar.age, in the server's local time. */
export function backupFileName(at: Date, trigger: BackupTrigger): string {
  const date = `${at.getFullYear()}${pad(at.getMonth() + 1)}${pad(at.getDate())}`;
  const time = `${pad(at.getHours())}${pad(at.getMinutes())}${pad(at.getSeconds())}`;
  return `spuntino-${date}-${time}-${trigger}${ARCHIVE_EXT}`;
}

export const SAFE_FILE = /^spuntino-\d{8}-\d{6}-[a-z_]+\.tar\.age$/;

export function filePath(ctx: BackupContext, fileName: string): string {
  if (!SAFE_FILE.test(fileName)) throw new BackupError('not_found', 'nome file non valido');
  return path.join(ctx.deps.backupDir, fileName);
}
