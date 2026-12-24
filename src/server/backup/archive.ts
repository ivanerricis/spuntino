import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { BackupError, runPipeline } from './tools';

/** age-encrypted tar: manifest.json + db.dump (pg_dump custom format) + the uploads folder. */
export const ARCHIVE_EXT = '.tar.age';
export const MANIFEST = 'manifest.json';
export const DUMP = 'db.dump';
export const ARCHIVE_FORMAT = 1;

export interface Manifest {
  format: typeof ARCHIVE_FORMAT;
  app: 'spuntino';
  appVersion: string;
  /** Tag of the last migration applied when the backup was taken, e.g. 0004_rating_image. */
  schemaVersion: string;
  createdAt: string;
  trigger: string;
  dumpSha256: string;
  dumpBytes: number;
  /** Name of the uploads folder inside the archive (the basename of UPLOADS_DIR). */
  uploadsEntry: string;
}

const HOUR = 60 * 60 * 1000;

export async function sha256File(file: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

/**
 * Writes the identity to a fresh 0600 file in the temporary directory (PrivateTmp under systemd),
 * runs `fn` with its path and always removes it. The identity never appears on a command line.
 */
export function withIdentityFile<T>(identity: string, fn: (file: string) => Promise<T>): Promise<T> {
  return withSecretFile(`${identity}\n`, fn);
}

/** A secret (age identity, SMB credentials) in a fresh 0600 temporary file, removed when `fn` settles. */
export async function withSecretFile<T>(content: string, fn: (file: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'spuntino-secret-'));
  const file = path.join(dir, `${randomUUID()}.txt`);
  try {
    await writeFile(file, content, { mode: 0o600, flag: 'wx' });
    return await fn(file);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** tar failed only because a photo was added or removed while it was reading: worth one more try. */
export class FilesChangedError extends BackupError {
  constructor(detail?: string) {
    super('archive', detail);
  }
}

const CHANGED =
  /(file changed as we read it|File removed before we read it|File shrank by .*|Cannot (stat|open): No such file or directory)$/;

/**
 * Judges a failed tar (C locale): exit 1 or 2 where every complaint is about a file that changed or vanished.
 * One other complaint (permission, disk) and it is a real failure.
 */
export function judgeArchive(stderr: string, failure: BackupError | null): BackupError | null {
  if (failure?.code !== 'archive' || !/^tar -cf uscita [12]:/.test(failure.detail ?? '')) return failure;
  const complaints = stderr
    .split(/\r?\n/)
    .filter((l) => /^(\S*[\\/])?tar(\.exe)?: /.test(l) && !l.includes('Exiting with failure status'));
  if (complaints.length === 0 || !complaints.every((l) => CHANGED.test(l))) return failure;
  return new FilesChangedError(failure.detail);
}

/** tar the staging files and the uploads folder, encrypt to the recipient, write `outFile`. */
export async function createArchive(opts: {
  stagingDir: string;
  uploadsDir: string;
  recipient: string;
  outFile: string;
}): Promise<void> {
  await runPipeline(
    [
      {
        step: {
          command: 'tar',
          args: [
            '-cf',
            '-',
            '-C',
            opts.stagingDir,
            MANIFEST,
            DUMP,
            '-C',
            path.dirname(opts.uploadsDir),
            path.basename(opts.uploadsDir),
          ],
          // judgeArchive reads the messages.
          env: { LC_ALL: 'C' },
        },
        failCode: 'archive',
      },
      { step: { command: 'age', args: ['-r', opts.recipient, '-o', opts.outFile] }, failCode: 'encrypt' },
    ],
    { timeoutMs: 2 * HOUR, inspect: judgeArchive },
  );
}

/** Rejects absolute paths, `..` segments, links, and anything but the manifest, the dump and one folder. */
export function checkEntries(names: string[], verbose: string[]): { uploadsEntry: string | null } {
  let folder: string | null = null;
  for (const raw of names) {
    const name = raw.replace(/\\/g, '/').replace(/^\.\//, '');
    if (!name) continue;
    if (name.startsWith('/') || /^[A-Za-z]:/.test(name) || name.split('/').includes('..')) {
      throw new BackupError('invalid_archive', `percorso non ammesso: ${name}`);
    }
    const top = name.split('/')[0]!;
    if (top === MANIFEST || top === DUMP) continue;
    if (folder !== null && folder !== top) throw new BackupError('invalid_archive', `voce inattesa: ${top}`);
    folder = top;
  }
  for (const line of verbose) {
    if (/^[lh]/.test(line) || / link to /.test(line)) {
      throw new BackupError('invalid_archive', 'collegamenti non ammessi');
    }
  }
  if (!names.some((n) => n.replace(/^\.\//, '') === MANIFEST) || !names.some((n) => n.replace(/^\.\//, '') === DUMP)) {
    throw new BackupError('invalid_archive', 'manifest o dump mancanti');
  }
  return { uploadsEntry: folder };
}

/**
 * Name of the photo folder inside the extracted archive. An archive without photos has no such entry to compare
 * with, and the name written in the manifest ends up in a path: it must be a plain one.
 */
export function uploadsFolder(manifest: Pick<Manifest, 'uploadsEntry'>, entry: string | null): string {
  const name: unknown = manifest.uploadsEntry;
  const plain = typeof name === 'string' && /^[^/\\:\0]+$/.test(name) && !['.', '..', MANIFEST, DUMP].includes(name);
  if (!plain || (entry !== null && entry !== name)) throw new BackupError('invalid_archive', 'cartella delle foto');
  return name as string;
}

async function listArchive(file: string, identityFile: string, verbose: boolean): Promise<string[]> {
  const out = await runPipeline(
    [
      { step: { command: 'age', args: ['-d', '-i', identityFile] }, failCode: 'encrypt' },
      { step: { command: 'tar', args: [verbose ? '-tvf' : '-tf', '-'] }, failCode: 'invalid_archive' },
    ],
    { input: createReadStream(file), timeoutMs: 2 * HOUR },
  );
  return out.split(/\r?\n/).filter(Boolean);
}

/** Decrypts and lists the archive: proves the file is readable with our key and well formed. */
export async function verifyArchive(file: string, identity: string): Promise<{ uploadsEntry: string | null }> {
  return withIdentityFile(identity, async (id) =>
    checkEntries(await listArchive(file, id, false), await listArchive(file, id, true)),
  );
}

/** Checks the entries, then decrypts and extracts into `destDir` (which must exist and be empty). */
export async function extractArchive(
  file: string,
  identity: string,
  destDir: string,
): Promise<{ uploadsEntry: string | null }> {
  return withIdentityFile(identity, async (id) => {
    const entries = checkEntries(await listArchive(file, id, false), await listArchive(file, id, true));
    // On Windows (development) GNU tar would read "\b" in the path as an escape.
    const dir = destDir.split(path.sep).join('/');
    await runPipeline(
      [
        { step: { command: 'age', args: ['-d', '-i', id] }, failCode: 'encrypt' },
        { step: { command: 'tar', args: ['-xf', '-', '-C', dir] }, failCode: 'invalid_archive' },
      ],
      { input: createReadStream(file), timeoutMs: 2 * HOUR },
    );
    return entries;
  });
}
