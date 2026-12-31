import { createHash, randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { type Readable, Writable } from 'node:stream';
import type { BackupErrorCode } from '@shared/backup';
import { withSecretFile } from './archive';
import { BackupError, runPipeline, type Step } from './tools';

/**
 * SMB/NAS access through the `smbclient` program (Debian package), as the service user, without mounts or
 * root (docs/analisi.md §10.3). One operation per call: the exit code then says whether it worked, and the
 * NT_STATUS codes on stderr say why not. Every value that reaches the command line was checked by the
 * allowlists in @shared/backup; the password goes through a 0600 credentials file, never argv.
 */
export interface SmbTarget {
  host: string;
  share: string;
  /** Folder inside the share, "a/b"; "" = the root. */
  path: string;
  domain: string;
  username: string;
  password: string;
}

/**
 * What one copy (one run on one destination) knows about its own files on the remote, kept across retries:
 * only what this copy put there may be removed. Another server using the same folder can pick the same name.
 */
export interface UploadState {
  /** Something may have been written: the next attempt starts by removing it. */
  started?: boolean;
  /** The final file may already be there, complete: a rename with no answer, or a copy interrupted earlier. */
  renaming?: boolean;
  /** Cloud: the final name was free before this copy wrote anything. */
  free?: boolean;
  /** The final file was put there by this copy. */
  ownsFinal?: boolean;
}

export interface SmbClient {
  /** Log in, create the folder, write a test file, read it back and delete it. */
  test(target: SmbTarget, timeoutMs?: number): Promise<void>;
  /** Copies `localFile` as `name` (via name.part + rename), then reads it back and compares the SHA-256. */
  upload(target: SmbTarget, localFile: string, name: string, sha256: string, state?: UploadState): Promise<void>;
  /** Writes the remote file to `out`. */
  download(target: SmbTarget, name: string, out: Writable): Promise<void>;
  /** Deletes the remote file; a file already gone is fine. */
  remove(target: SmbTarget, name: string): Promise<void>;
}

const HOUR = 60 * 60 * 1000;
export const SMB_TEST_TIMEOUT_MS = 10_000;
/** How long a failed copy may spend removing what it left behind. */
export const CLEANUP_TIMEOUT_MS = 15_000;

/**
 * smbclient's -t is the time limit of one request: it must end before the limit of the whole process, or the
 * process is killed first and the NT_STATUS saying what happened is lost.
 */
export function smbTimeoutSec(timeoutMs: number): number {
  const total = timeoutMs / 1000;
  return Math.max(1, Math.min(Math.floor(total - Math.min(5, total / 5)), 60));
}
/** Names this app writes: anything else on the share is never touched. */
const SAFE_NAME = /^(?:spuntino-\d{8}-\d{6}-[a-z_]+\.tar\.age(?:\.part)?|\.spuntino-test-[0-9a-f]{16})$/;

const STATUS_CODES: Array<[RegExp, BackupErrorCode]> = [
  [
    /^(LOGON_FAILURE|WRONG_PASSWORD|NO_SUCH_USER|ACCOUNT_(DISABLED|LOCKED_OUT|RESTRICTION|EXPIRED)|PASSWORD_(EXPIRED|MUST_CHANGE)|LOGON_TYPE_NOT_GRANTED)$/,
    'smb_auth',
  ],
  [/^BAD_NETWORK_NAME$/, 'smb_share'],
  [
    /^(OBJECT_(PATH|NAME)_NOT_FOUND|OBJECT_PATH_SYNTAX_BAD|NO_SUCH_FILE|NOT_A_DIRECTORY|OBJECT_NAME_INVALID)$/,
    'smb_path',
  ],
  [/^(ACCESS_DENIED|MEDIA_WRITE_PROTECTED|SHARING_VIOLATION|CANNOT_DELETE)$/, 'permission'],
  [/^(DISK_FULL|QUOTA_EXCEEDED)$/, 'disk_full'],
  [/^OBJECT_NAME_(COLLISION|EXISTS)$/, 'smb_exists'],
  [
    /^(IO_TIMEOUT|HOST_UNREACHABLE|NETWORK_UNREACHABLE|CONNECTION_(REFUSED|RESET|DISCONNECTED|ABORTED)|BAD_NETWORK_PATH|PIPE_BROKEN|UNSUCCESSFUL|INVALID_NETWORK_RESPONSE|NO_LOGON_SERVERS|NETWORK_NAME_DELETED|ADDRESS_NOT_ASSOCIATED)$/,
    'network',
  ],
];

/**
 * Error from smbclient's stderr, or null when it reports nothing wrong. `allow` lists statuses that are fine
 * for this operation (OBJECT_NAME_COLLISION on mkdir: the folder is already there).
 */
export function classifySmb(stderr: string, failure: BackupError | null, allow: string[] = []): BackupError | null {
  if (failure?.code === 'tool_missing' || failure?.code === 'timeout') return failure;
  const statuses = [...stderr.matchAll(/NT_STATUS_([A-Z_]+)/g)].map((m) => m[1]!);
  const real = statuses.filter(
    (s) =>
      !allow.includes(s) &&
      // Harmless notice printed by "get" on servers without shadow copies.
      !(s === 'INVALID_DEVICE_REQUEST' && /shadow copy/.test(stderr)),
  );
  if (real.length === 0) {
    if (!failure) return null;
    // Exit code ≠ 0 but only allowed statuses (mkdir of an existing folder): fine.
    if (statuses.length > 0) return null;
    return new BackupError('unknown', failure.detail);
  }
  const status = real[0]!;
  const match = STATUS_CODES.find(([re]) => re.test(status));
  return new BackupError(match?.[1] ?? 'unknown', `NT_STATUS_${status}`);
}

/** Errors worth another attempt: the NAS may come back (wake-up from standby, Wi-Fi, reboot). */
export const isRetryable = (err: unknown) =>
  err instanceof BackupError && (err.code === 'network' || err.code === 'timeout');

const quote = (value: string) => `"${value}"`;

export interface SmbToolsConfig {
  /** Development only: run smbclient inside this Docker container (the dev Samba). Refused in production. */
  dockerContainer?: string | undefined;
}

/** Credentials file for `smbclient -A` (one "key = value" per line; values were checked: no newlines). */
export function authFile(target: SmbTarget): string {
  return `username = ${target.username}\npassword = ${target.password}\n${target.domain ? `domain = ${target.domain}\n` : ''}`;
}

/** Command line for one smbclient operation. `credentials` is the path of the authfile (native mode only). */
export function smbStep(
  config: SmbToolsConfig,
  target: SmbTarget,
  command: string,
  opts: { dir: boolean; timeoutSec: number; credentials: string | null },
): Step {
  const base = [`//${target.host}/${target.share}`, '-m', 'SMB3', '-E', '-t', String(opts.timeoutSec)];
  if (opts.dir && target.path) base.push('-D', target.path);
  if (!config.dockerContainer) {
    return { command: 'smbclient', args: [...base, '-A', opts.credentials!, '-c', command] };
  }
  // Inside the container: the password through the environment (PASSWD), never on argv.
  const who = ['-U', target.username, ...(target.domain ? ['-W', target.domain] : [])];
  return {
    command: 'docker',
    args: ['exec', '-i', '-e', 'PASSWD', config.dockerContainer, 'smbclient', ...base, ...who, '-c', command],
    env: { PASSWD: target.password },
  };
}

function checkName(name: string): void {
  if (!SAFE_NAME.test(name)) throw new BackupError('invalid_archive', `nome non ammesso: ${name}`);
}

/** Hashes what it receives, like `sha256sum`. */
class HashSink extends Writable {
  private readonly hash = createHash('sha256');
  bytes = 0;
  override _write(chunk: Buffer, _enc: BufferEncoding, done: () => void) {
    this.hash.update(chunk);
    this.bytes += chunk.length;
    done();
  }
  digest() {
    return this.hash.digest('hex');
  }
}

export function createSmbClient(config: SmbToolsConfig = {}): SmbClient {
  const run = async (
    target: SmbTarget,
    command: string,
    opts: {
      dir?: boolean;
      timeoutMs: number;
      allow?: string[];
      input?: string | Readable;
      output?: Writable;
    },
  ): Promise<string> => {
    const timeoutSec = smbTimeoutSec(opts.timeoutMs);
    const go = (credentials: string | null) =>
      runPipeline(
        [
          {
            step: smbStep(config, target, command, { dir: opts.dir ?? true, timeoutSec, credentials }),
            failCode: 'unknown',
          },
        ],
        {
          timeoutMs: opts.timeoutMs,
          ...(opts.input !== undefined ? { input: opts.input } : {}),
          ...(opts.output ? { output: opts.output } : {}),
          inspect: (stderr, failure) => classifySmb(stderr, failure, opts.allow),
        },
      );
    return config.dockerContainer ? go(null) : withSecretFile(authFile(target), go);
  };

  const ensureDir = async (target: SmbTarget, timeoutMs: number) => {
    if (!target.path) return;
    const parts = target.path.split('/');
    const commands = parts.map((_, i) => `mkdir ${quote(parts.slice(0, i + 1).join('/'))}`).join('; ');
    await run(target, commands, { dir: false, timeoutMs, allow: ['OBJECT_NAME_COLLISION'] });
  };

  const readBack = async (target: SmbTarget, name: string, timeoutMs: number) => {
    const sink = new HashSink();
    await run(target, `get ${quote(name)} -`, { timeoutMs, output: sink });
    return sink.digest();
  };

  const isMissing = (err: unknown) =>
    err instanceof BackupError && /OBJECT_(NAME|PATH)_NOT_FOUND|NO_SUCH_FILE/.test(err.detail ?? '');

  /**
   * After a rename without an answer only the content tells whose file has the name: name.part being gone
   * does not prove it (a removal whose answer was lost does that too). True when it is this copy, complete.
   */
  const arrived = async (target: SmbTarget, name: string, sha256: string) => {
    try {
      return (await readBack(target, name, 2 * HOUR)) === sha256;
    } catch (err) {
      if (isMissing(err)) return false;
      throw err;
    }
  };

  /** Removes what an earlier attempt of this copy left: name.part, and the final file only if it is its own. */
  const discard = async (target: SmbTarget, name: string, state: UploadState, timeoutMs: number) => {
    const deadline = Date.now() + timeoutMs;
    const del = async (file: string) => {
      try {
        await run(target, `del ${quote(file)}`, { timeoutMs: Math.max(deadline - Date.now(), 1000) });
      } catch (err) {
        if (!isMissing(err)) throw err;
      }
    };
    await del(`${name}.part`);
    if (state.ownsFinal) {
      await del(name);
      state.ownsFinal = false;
    }
  };

  return {
    async test(target, timeoutMs = SMB_TEST_TIMEOUT_MS) {
      const deadline = Date.now() + timeoutMs;
      const left = () => {
        const ms = deadline - Date.now();
        if (ms <= 0) throw new BackupError('timeout', 'test oltre il limite');
        return ms;
      };
      const name = `.spuntino-test-${randomBytes(8).toString('hex')}`;
      const content = `spuntino ${new Date().toISOString()}\n`;
      await ensureDir(target, left());
      await run(target, `put - ${quote(name)}`, { timeoutMs: left(), input: content });
      try {
        const got = await readBack(target, name, left());
        if (got !== createHash('sha256').update(content).digest('hex'))
          throw new BackupError('verify_failed', 'file di prova diverso');
      } finally {
        await run(target, `del ${quote(name)}`, { timeoutMs: Math.max(left(), 1000) }).catch(() => {});
      }
    },

    async upload(target, localFile, name, sha256, state = {}) {
      checkName(name);
      const part = `${name}.part`;
      if (state.renaming) {
        const done = await arrived(target, name, sha256);
        // Answered now: a file that is not this copy stays, and the rename below will fail on it.
        state.renaming = false;
        if (done) {
          await discard(target, name, state, CLEANUP_TIMEOUT_MS).catch(() => {});
          return;
        }
      }
      // Without this the rename of a new attempt fails on the file left by the previous one.
      if (state.started) await discard(target, name, state, 60_000);
      await ensureDir(target, 60_000);
      try {
        state.started = true;
        await run(target, `put - ${quote(part)}`, { timeoutMs: 2 * HOUR, input: createReadStream(localFile) });
        state.renaming = true;
        try {
          // Never overwrites: with the name taken it fails, and that file is not this copy's.
          await run(target, `rename ${quote(part)} ${quote(name)}`, { timeoutMs: 60_000 });
          state.ownsFinal = true;
          state.renaming = false;
        } catch (err) {
          if (!isRetryable(err)) state.renaming = false;
          throw err;
        }
        const got = await readBack(target, name, 2 * HOUR);
        if (got !== sha256) throw new BackupError('verify_failed', 'copia sul NAS diversa dall’originale');
      } catch (err) {
        // Best effort: a NAS out of reach keeps them until the next attempt, and the reason stays `err`.
        await discard(target, name, state, CLEANUP_TIMEOUT_MS).catch(() => {});
        throw err;
      }
    },

    async download(target, name, out) {
      checkName(name);
      await run(target, `get ${quote(name)} -`, { timeoutMs: 2 * HOUR, output: out });
    },

    async remove(target, name) {
      checkName(name);
      await run(target, `del ${quote(name)}`, { timeoutMs: 60_000, allow: ['NO_SUCH_FILE', 'OBJECT_NAME_NOT_FOUND'] });
    },
  };
}

/** Runs `fn` up to `attempts` times, waiting 2 s, 4 s, … between tries, only for network errors. */
export async function withRetry<T>(
  fn: (attempt: number) => Promise<T>,
  opts: { attempts?: number; baseDelayMs?: number } = {},
): Promise<T> {
  const { attempts = 3, baseDelayMs = 2000 } = opts;
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn(attempt);
    } catch (err) {
      if (attempt >= attempts || !isRetryable(err)) throw err;
      await new Promise((r) => setTimeout(r, baseDelayMs * 2 ** (attempt - 1)));
    }
  }
}
