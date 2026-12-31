import { createHash, randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import {
  CLOUD_SECTION,
  normalizeCloudPath,
  parseRcloneSection,
  type BackupErrorCode,
  type CloudBackend,
} from '@shared/backup';
import { withSecretFile } from './archive';
import { CLEANUP_TIMEOUT_MS, type UploadState } from './smb';
import { BackupError, classifyError, startStep, type Step } from './tools';

/**
 * Cloud copies through the `rclone` program (Debian package), as the service user. The configuration section
 * pasted by the admin goes into a 0600 temporary file, never argv; after every operation the file is read
 * again, because rclone writes refreshed OAuth tokens into it.
 *
 * Behaviour of rclone 1.60 (Debian 13) that shapes this file:
 *  - `deletefile` answers "doesn't exist" also with wrong credentials or no network, so files are removed with
 *    `delete --include`, which lists the folder and fails for the real reason;
 *  - `copyto` from a missing remote file exits 0 without writing anything;
 *  - on s3 a missing bucket is created unless `--s3-no-check-bucket` is given;
 *  - `moveto` overwrites, so an upload first checks that the final name is free.
 */
export interface CloudTarget {
  /** Canonical rclone section, "[spuntino]" first. Replaced here when rclone refreshes a token. */
  config: string;
  backend: CloudBackend;
  /** Folder on the remote, "a/b"; for s3 the first part is the bucket. */
  path: string;
  /** Called with the new section when rclone changed it, so it can be saved. */
  onConfigChange?: (config: string) => Promise<void>;
}

export interface CloudClient {
  /** Create the folder, write a probe file, check it and delete it. */
  test(target: CloudTarget, timeoutMs?: number): Promise<void>;
  /** Copies `localFile` as `name` (via name.part + move), then checks size and, when the backend has it, MD5. */
  upload(target: CloudTarget, localFile: string, name: string, state?: UploadState): Promise<void>;
  /** Writes the remote file to the path `outFile`. */
  download(target: CloudTarget, name: string, outFile: string): Promise<void>;
  /** Deletes the remote file; a file already gone is fine. */
  remove(target: CloudTarget, name: string): Promise<void>;
}

export interface RcloneToolsConfig {
  /** rclone's cache: inside the app's data folder, because the service cannot write anywhere else. */
  cacheDir: string;
  /** Development only: run rclone inside this Docker container. Refused in production. */
  dockerContainer?: string | undefined;
}

const HOUR = 60 * 60 * 1000;
export const CLOUD_TEST_TIMEOUT_MS = 30_000;
/** Names this app writes: anything else on the remote is never touched. No glob characters can pass. */
const SAFE_NAME = /^(?:spuntino-\d{8}-\d{6}-[a-z_]+\.tar\.age(?:\.part)?|\.spuntino-test-[0-9a-f]{16})$/;

const CODES: Array<[BackupErrorCode, RegExp]> = [
  ['cloud_config', /didn't find section|couldn't find type of fs|didn't find backend|unknown backend/i],
  ['timeout', /context deadline exceeded|Client\.Timeout|request timed out/i],
  // Before auth: a token that cannot be fetched because the network is down is a network problem, and
  // Google reports rate limits as 403.
  [
    'network',
    /dial (tcp|udp)|no such host|connection (refused|reset)|network is unreachable|no route to host|TLS handshake|send request failed|i\/o timeout|unexpected EOF|broken pipe|rateLimitExceeded|too[ _]many[ _]requests|SlowDown|status code: 50[0234]/i,
  ],
  // Before auth: Google reports a full drive as 403.
  [
    'cloud_quota',
    /quota ?(has been )?exceeded|storageQuotaExceeded|insufficient[ _]?(storage|space)|quotaLimitReached|XMinioStorageFull|not enough space|status code: 507|\b507 Insufficient/i,
  ],
  [
    'cloud_path',
    /NoSuchBucket|directory not found|object not found|itemNotFound|path\/not_found|status code: 404|Error 404/i,
  ],
  [
    'cloud_auth',
    /invalid_grant|invalid_client|unauthorized_client|couldn't fetch token|empty token found|token (has been )?(expired|revoked)|expired_access_token|invalid_access_token|InvalidAuthenticationToken|unauthenticated|AccessDenied|access denied|SignatureDoesNotMatch|InvalidAccessKeyId|Credential access key|Forbidden|Unauthorized|status code: 40[13]|Error 40[13]/i,
  ],
  // The service does not know what rclone asked of it, whatever the keys (R2 with rclone 1.60).
  ['cloud_unsupported', /NotImplemented|status code: 501/i],
  ['cloud_config', /failed to (load|parse) config|couldn't decrypt config|failed to create file system/i],
];

/** The error messages in rclone's stderr: JSON log lines (--use-json-log) and the plain "Failed to …" ones. */
function errorText(stderr: string): string {
  const messages: string[] = [];
  for (const line of stderr.split('\n')) {
    if (!line.trim()) continue;
    try {
      const entry = JSON.parse(line) as { level?: string; msg?: string };
      if (entry.level !== 'info' && entry.level !== 'debug' && entry.level !== 'warning' && entry.msg)
        messages.push(entry.msg);
    } catch {
      // Plain text, or the first line cut in half by the size limit on stderr.
      messages.push(line);
    }
  }
  return messages.join('\n');
}

/** Why an rclone command failed (exit code ≠ 0). The detail is for the server log only. */
export function classifyRclone(stderr: string, exitCode: number | null): BackupError {
  const text = errorText(stderr) || stderr;
  const detail = `rclone uscita ${exitCode}: ${text.trim().split('\n').slice(-3).join(' | ').slice(0, 400)}`;
  const match = CODES.find(([, re]) => re.test(text));
  // Exit code 3 = directory not found (rclone's own list).
  return new BackupError(match?.[0] ?? (exitCode === 3 ? 'cloud_path' : 'unknown'), detail);
}

/** "spuntino:folder/file". The folder was validated, and is checked again: it must never look like a flag. */
export function remotePath(target: Pick<CloudTarget, 'path'>, name?: string): string {
  if (normalizeCloudPath(target.path) !== target.path) throw new BackupError('cloud_path', 'cartella non ammessa');
  return `${CLOUD_SECTION}:${target.path}${name ? `/${name}` : ''}`;
}

/** Command line of one rclone operation: an argument array, never a shell. */
export function rcloneArgs(
  target: Pick<CloudTarget, 'backend'>,
  files: { config: string; cacheDir: string },
  command: string[],
): string[] {
  return [
    '--config',
    files.config,
    '--cache-dir',
    files.cacheDir,
    '--low-level-retries',
    '3',
    '--retries',
    '1',
    '--contimeout',
    '15s',
    '--timeout',
    '60s',
    '--use-json-log',
    '-v',
    '--stats',
    '0',
    // Buckets are made by the admin; keys limited to one bucket (R2) cannot even ask whether it exists.
    // After an upload rclone 1.60 asks for that exact version of the file, and R2 answers 501: `verify` checks it.
    ...(target.backend === 's3' ? ['--s3-no-check-bucket', '--s3-no-head'] : []),
    // Drive moves deleted files to the trash, which still fills the quota: pruned backups must free their space.
    ...(target.backend === 'drive' ? ['--drive-use-trash=false'] : []),
    ...command,
  ];
}

/** The section rclone left in the file, when it differs from `before` and is still a valid one; else null. */
export function refreshedConfig(before: string, after: string): string | null {
  const parsed = parseRcloneSection(after);
  if (!parsed.ok) return null;
  const old = parseRcloneSection(before);
  const canonical = (entries: [string, string][]) => JSON.stringify([...entries].sort(([a], [b]) => (a < b ? -1 : 1)));
  if (old.ok && canonical(old.entries) === canonical(parsed.entries)) return null;
  return parsed.text;
}

async function runStep(step: Step, timeoutMs: number): Promise<string> {
  const running = startStep(step, 'unknown', timeoutMs);
  let stdout = '';
  running.child.stdout!.on('data', (chunk: Buffer) => {
    stdout += chunk.toString('utf8');
  });
  running.child.stdin!.end();
  try {
    await running.done;
  } catch (err) {
    const e = classifyError(err);
    if (e.code === 'tool_missing' || e.code === 'timeout') throw e;
    if (running.child.exitCode === null) throw e;
    throw classifyRclone(running.stderr(), running.child.exitCode);
  }
  return stdout;
}

/** The configuration file and the local files of one operation, where rclone can reach them. */
interface Session {
  rclone(command: string[], timeoutMs: number): Promise<string>;
  /** Makes a local file readable by rclone and returns its path there. */
  input(localFile: string): Promise<string>;
  /** A path rclone can write; `collect` then puts the result in `localFile`. */
  output(localFile: string): { path: string; collect: () => Promise<void> };
}

async function save(target: CloudTarget, configFile: string): Promise<void> {
  const after = await readFile(configFile, 'utf8').catch(() => '');
  const next = refreshedConfig(target.config, after);
  if (next === null) return;
  target.config = next;
  // Saving is best effort: the operation itself must not fail for it.
  await target.onConfigChange?.(next).catch(() => {});
}

async function withSession<T>(
  config: RcloneToolsConfig,
  target: CloudTarget,
  fn: (s: Session) => Promise<T>,
): Promise<T> {
  // A stored configuration is checked again: it may have been saved before a rule of the parser.
  if (!parseRcloneSection(target.config).ok) throw new BackupError('cloud_config', 'configurazione non accettata');
  return withSecretFile(target.config, async (configFile) => {
    const container = config.dockerContainer;
    if (!container) {
      await mkdir(config.cacheDir, { recursive: true });
      const session: Session = {
        rclone: (command, timeoutMs) =>
          runStep(
            {
              command: 'rclone',
              args: rcloneArgs(target, { config: configFile, cacheDir: config.cacheDir }, command),
            },
            timeoutMs,
          ),
        input: async (localFile) => localFile,
        output: (localFile) => ({ path: localFile, collect: async () => {} }),
      };
      try {
        return await fn(session);
      } finally {
        await save(target, configFile);
      }
    }
    // Docker (development): a throwaway folder in the container, files moved with `docker cp`.
    const dir = `/tmp/spuntino-rclone-${randomBytes(8).toString('hex')}`;
    const inner = `${dir}/rclone.conf`;
    const docker = (args: string[], timeoutMs = 60_000) => runStep({ command: 'docker', args }, timeoutMs);
    try {
      await docker(['exec', container, 'mkdir', '-m', '700', dir]);
      await docker(['cp', configFile, `${container}:${inner}`]);
      const session: Session = {
        rclone: (command, timeoutMs) =>
          docker(
            [
              'exec',
              container,
              'rclone',
              ...rcloneArgs(target, { config: inner, cacheDir: '/tmp/rclone-cache' }, command),
            ],
            timeoutMs,
          ),
        input: async (localFile) => {
          const file = `${dir}/${path.basename(localFile)}`;
          await docker(['cp', localFile, `${container}:${file}`], HOUR);
          return file;
        },
        output: (localFile) => {
          const file = `${dir}/${path.basename(localFile)}`;
          return {
            path: file,
            collect: async () => {
              // Nothing written (missing remote file): the caller finds no local file.
              await docker(['cp', `${container}:${file}`, localFile], HOUR).catch(() => {});
            },
          };
        },
      };
      try {
        return await fn(session);
      } finally {
        await docker(['cp', `${container}:${inner}`, configFile]).catch(() => {});
        await save(target, configFile);
      }
    } finally {
      await docker(['exec', container, 'rm', '-rf', dir]).catch(() => {});
    }
  });
}

interface LsEntry {
  Name: string;
  Size: number;
  IsDir: boolean;
  Hashes?: Record<string, string>;
}

function checkName(name: string): void {
  if (!SAFE_NAME.test(name)) throw new BackupError('invalid_archive', `nome non ammesso: ${name}`);
}

async function md5File(file: string): Promise<string> {
  const hash = createHash('md5');
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

export function createCloudClient(config: RcloneToolsConfig): CloudClient {
  const remove = async (s: Session, target: CloudTarget, name: string, timeoutMs = 60_000) => {
    try {
      await s.rclone(['delete', '--max-depth', '1', '--include', `/${name}`, remotePath(target)], timeoutMs);
    } catch (err) {
      // The folder itself is gone, so the file is too.
      if (!(err instanceof BackupError && err.code === 'cloud_path' && /directory not found/.test(err.detail ?? '')))
        throw err;
    }
  };

  /** The remote file's entry, or null when it is not there. */
  const entry = async (s: Session, target: CloudTarget, name: string, timeoutMs: number) => {
    const out = await s.rclone(['lsjson', '--hash', remotePath(target, name)], timeoutMs);
    const list = JSON.parse(out || '[]') as LsEntry[];
    return list.find((e) => !e.IsDir && e.Name === name) ?? null;
  };

  /** Whether a file of that name is there; a folder not created yet means it is not. */
  const exists = async (s: Session, target: CloudTarget, name: string) => {
    try {
      return (await entry(s, target, name, 60_000)) !== null;
    } catch (err) {
      if (err instanceof BackupError && err.code === 'cloud_path' && /directory not found/.test(err.detail ?? ''))
        return false;
      throw err;
    }
  };

  /** Removes what an attempt of this copy left: name.part, and the final file only if it is its own. */
  const discard = async (s: Session, target: CloudTarget, name: string, state: UploadState, timeoutMs: number) => {
    const deadline = Date.now() + timeoutMs;
    const left = () => Math.max(deadline - Date.now(), 1000);
    await remove(s, target, `${name}.part`, left());
    if (state.ownsFinal) {
      await remove(s, target, name, left());
      state.ownsFinal = false;
    }
  };

  const verify = async (s: Session, target: CloudTarget, localFile: string, name: string, timeoutMs: number) => {
    const found = await entry(s, target, name, timeoutMs);
    const { size } = await stat(localFile);
    if (!found || found.Size !== size) throw new BackupError('verify_failed', 'copia sul cloud incompleta');
    const md5 = Object.entries(found.Hashes ?? {}).find(([k]) => k.toLowerCase() === 'md5')?.[1];
    if (md5 && md5 !== (await md5File(localFile)))
      throw new BackupError('verify_failed', 'copia sul cloud diversa dall’originale');
  };

  return {
    async test(target, timeoutMs = CLOUD_TEST_TIMEOUT_MS) {
      // In development every command also pays for `docker exec`, seconds of it on a busy machine.
      const deadline = Date.now() + timeoutMs * (config.dockerContainer ? 3 : 1);
      const left = () => {
        const ms = deadline - Date.now();
        if (ms <= 0) throw new BackupError('timeout', 'test oltre il limite');
        return ms;
      };
      const name = `.spuntino-test-${randomBytes(8).toString('hex')}`;
      await withSecretFile(`spuntino ${new Date().toISOString()}\n`, (probe) =>
        withSession(config, target, async (s) => {
          // s3 has no folders: a wrong bucket shows when the probe is written.
          if (target.backend !== 's3') await s.rclone(['mkdir', remotePath(target)], left());
          await s.rclone(['copyto', await s.input(probe), remotePath(target, name)], left());
          try {
            await verify(s, target, probe, name, left());
          } finally {
            await remove(s, target, name, Math.max(deadline - Date.now(), 5000)).catch(() => {});
          }
        }),
      );
    },

    async upload(target, localFile, name, state = {}) {
      checkName(name);
      const part = `${name}.part`;
      await withSession(config, target, async (s) => {
        if (state.renaming) {
          // Taken up after an interruption: the file may have got there before it.
          if (await exists(s, target, name)) {
            await verify(s, target, localFile, name, 5 * 60_000);
            await discard(s, target, name, state, CLEANUP_TIMEOUT_MS).catch(() => {});
            return;
          }
          state.renaming = false;
        }
        if (state.started) await discard(s, target, name, state, 60_000);
        if (!state.free) {
          // Two servers on one folder can pick the same name: that backup is neither replaced nor removed.
          if (await exists(s, target, name))
            throw new BackupError('cloud_exists', `${name} è già sul cloud e non è di questa copia`);
          state.free = true;
        }
        try {
          state.started = true;
          await s.rclone(['copyto', await s.input(localFile), remotePath(target, part)], 2 * HOUR);
          // From here the final file can exist even if the command reports a failure.
          state.ownsFinal = true;
          await s.rclone(['moveto', remotePath(target, part), remotePath(target, name)], HOUR);
          await verify(s, target, localFile, name, 5 * 60_000);
        } catch (err) {
          // Best effort: they would take up space unseen by the retention, and the reason stays `err`.
          await discard(s, target, name, state, CLEANUP_TIMEOUT_MS).catch(() => {});
          throw err;
        }
      });
    },

    async download(target, name, outFile) {
      checkName(name);
      await withSession(config, target, async (s) => {
        const out = s.output(outFile);
        await s.rclone(['copyto', remotePath(target, name), out.path], 2 * HOUR);
        await out.collect();
        if (!(await stat(outFile).catch(() => null))) throw new BackupError('not_found', 'file non presente sul cloud');
      });
    },

    async remove(target, name) {
      checkName(name);
      await withSession(config, target, (s) => remove(s, target, name));
    },
  };
}
