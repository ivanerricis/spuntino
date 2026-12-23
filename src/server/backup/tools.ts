import { spawn, type ChildProcess } from 'node:child_process';
import type { Readable, Writable } from 'node:stream';
import type { BackupErrorCode } from '@shared/backup';
import { databaseErrorSummary } from '../logger';

/** A classified backup failure. `detail` goes only to the server log, never to the client or the database. */
export class BackupError extends Error {
  constructor(
    readonly code: BackupErrorCode,
    readonly detail?: string,
  ) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = 'BackupError';
  }
}

export interface Step {
  command: string;
  args: string[];
  /** Extra environment for the child only (PG* connection values): never on argv, never logged. */
  env?: Record<string, string>;
}

export interface ToolsConfig {
  databaseUrl: string;
  /**
   * Development only: run pg_dump / pg_restore / psql inside this Docker container (the dev PostgreSQL),
   * because Windows has no PostgreSQL 17 client. Refused in production by the config.
   */
  dockerContainer?: string | undefined;
}

export type PgTool = 'pg_dump' | 'pg_restore' | 'psql';

/**
 * libpq environment from DATABASE_URL, so the password (if any) is never visible in the process list.
 * In production the URL uses the Unix socket with peer auth (no password at all).
 */
export function pgEnv(databaseUrl: string): Record<string, string> {
  const u = new URL(databaseUrl);
  const env: Record<string, string> = {};
  const socket = u.searchParams.get('host');
  if (socket) env.PGHOST = socket;
  else if (u.hostname) env.PGHOST = u.hostname.replace(/^\[|\]$/g, '');
  if (u.port) env.PGPORT = u.port;
  if (u.username) env.PGUSER = decodeURIComponent(u.username);
  if (u.password) env.PGPASSWORD = decodeURIComponent(u.password);
  const database = decodeURIComponent(u.pathname.replace(/^\//, ''));
  if (database) env.PGDATABASE = database;
  const sslmode = u.searchParams.get('sslmode');
  if (sslmode) env.PGSSLMODE = sslmode;
  return env;
}

/** Command line for a PostgreSQL client tool, local or (development) inside the Docker container. */
export function pgStep(config: ToolsConfig, tool: PgTool, args: string[]): Step {
  const env = pgEnv(config.databaseUrl);
  if (!config.dockerContainer) return { command: tool, args, env };
  // Inside the container the server is on its default local socket: pass only user, password and database.
  const inner: Record<string, string> = {};
  for (const name of ['PGUSER', 'PGPASSWORD', 'PGDATABASE'] as const) if (env[name]) inner[name] = env[name];
  const passEnv = Object.keys(inner).flatMap((name) => ['-e', name]);
  return { command: 'docker', args: ['exec', '-i', ...passEnv, config.dockerContainer, tool, ...args], env: inner };
}

const STDERR_KEEP = 2000;

/**
 * What a child process may see of our environment: never APP_SECRET_KEY, DATABASE_URL or the other settings in
 * app.env. Upper case here, matched whatever the case (Windows has `Path`, proxies are often lower case).
 */
const CHILD_ENV = new Set([
  ...['PATH', 'HOME', 'USER', 'LOGNAME', 'LANG', 'LANGUAGE', 'TZ', 'TMPDIR', 'TEMP', 'TMP'],
  // Cloud and NAS copies from behind a proxy, or with a private certificate authority.
  ...['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY', 'SSL_CERT_FILE', 'SSL_CERT_DIR'],
  // Windows (development).
  ...['SYSTEMROOT', 'SYSTEMDRIVE', 'WINDIR', 'COMSPEC', 'PATHEXT', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH'],
  ...['APPDATA', 'LOCALAPPDATA', 'PROGRAMDATA', 'PROGRAMFILES'],
]);
/** Locale categories, and where the docker CLI finds the daemon (development). */
const CHILD_ENV_PREFIXES = ['LC_', 'DOCKER_'];

export function childEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const allowed = Object.entries(process.env).filter(([key]) => {
    const name = key.toUpperCase();
    return CHILD_ENV.has(name) || CHILD_ENV_PREFIXES.some((p) => name.startsWith(p));
  });
  return { ...Object.fromEntries(allowed), ...extra };
}

export interface RunningStep {
  child: ChildProcess;
  done: Promise<void>;
  stderr: () => string;
  /** Order in which the process exited, among every step started (Infinity while it runs). */
  exitOrder: () => number;
}

/** Counts process exits: 'exit' follows the real order, 'close' also waits for the stdio pipes and does not. */
let exits = 0;

/** Maps Node's spawn / fs errors to a backup error code. */
export function classifyError(err: unknown): BackupError {
  if (err instanceof BackupError) return err;
  const code = (err as NodeJS.ErrnoException | undefined)?.code;
  // The detail ends up in the logs: a database error would carry the query and its values.
  const message = databaseErrorSummary(err) ?? (err instanceof Error ? err.message : String(err));
  if (code === 'ENOSPC') return new BackupError('disk_full', message);
  if (code === 'EACCES' || code === 'EPERM') return new BackupError('permission', message);
  if (code === 'ENOENT') return new BackupError('not_found', message);
  return new BackupError('unknown', message);
}

/**
 * Starts one process. `done` resolves on exit code 0 and rejects with a classified BackupError otherwise.
 * stdin/stdout are piped so callers can connect files and other steps.
 */
export function startStep(step: Step, failCode: BackupErrorCode, timeoutMs: number): RunningStep {
  const child = spawn(step.command, step.args, {
    env: childEnv(step.env),
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let stderr = '';
  child.stderr!.on('data', (chunk: Buffer) => {
    stderr = (stderr + chunk.toString('utf8')).slice(-STDERR_KEEP);
  });
  let exitOrder = Infinity;
  child.on('exit', () => {
    exitOrder = ++exits;
  });
  const done = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new BackupError('timeout', `${step.command} oltre ${Math.round(timeoutMs / 1000)} s`));
    }, timeoutMs);
    timer.unref();
    child.on('error', (err: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      reject(
        err.code === 'ENOENT'
          ? new BackupError('tool_missing', `programma non trovato: ${step.command}`)
          : classifyError(err),
      );
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else
        reject(
          new BackupError(failCode, `${step.command} ${step.args[0] ?? ''} uscita ${code ?? signal}: ${tail(stderr)}`),
        );
    });
  });
  // A closed pipe on stdin (process exited early) must not crash the server: the exit code tells the story.
  child.stdin!.on('error', () => {});
  return { child, done, stderr: () => stderr, exitOrder: () => exitOrder };
}

function tail(text: string): string {
  return text.trim().split(/\r?\n/).slice(-3).join(' | ').slice(0, 400);
}

export interface PipelineOptions {
  /** Fed to the first step's stdin (a file stream, or text). Without it stdin is closed at once. */
  input?: Readable | string;
  /** Receives the last step's stdout. Without it stdout is collected and returned. */
  output?: Writable;
  timeoutMs: number;
  /**
   * Judges the result from the steps' stderr (smbclient reports failures there): returns the error to throw,
   * or null to accept. `failure` is the error the pipeline would throw otherwise (null when every step exited 0).
   */
  inspect?: (stderr: string, failure: BackupError | null) => BackupError | null;
}

/** Runs `a | b | …` and waits for every step. Returns the collected stdout when no output stream is given. */
export async function runPipeline(
  steps: Array<{ step: Step; failCode: BackupErrorCode }>,
  options: PipelineOptions,
): Promise<string> {
  const running = steps.map(({ step, failCode }) => startStep(step, failCode, options.timeoutMs));
  let firstError: unknown;
  const killedByUs = new Set<ChildProcess>();
  const killAll = () => {
    for (const r of running)
      if (r.child.exitCode === null && r.child.signalCode === null) {
        killedByUs.add(r.child);
        r.child.kill('SIGKILL');
      }
    if (options.input && typeof options.input !== 'string') options.input.destroy();
  };
  for (let i = 0; i < running.length - 1; i++) running[i]!.child.stdout!.pipe(running[i + 1]!.child.stdin!);

  // pipe() does not forward source errors: a missing or unreadable input file must reject, never crash.
  let inputDone: Promise<void> = Promise.resolve();
  const first = running[0]!.child.stdin!;
  if (options.input === undefined) first.end();
  else if (typeof options.input === 'string') first.end(options.input);
  else {
    const input = options.input;
    // A reader may stop early (pg_restore --list reads only the table of contents): the broken pipe is not
    // an error by itself, the step's exit code says whether it worked.
    first.on('error', () => {});
    inputDone = new Promise<void>((resolve, reject) => {
      input.on('end', resolve);
      // destroy() after another failure ends it with 'close' only.
      input.on('close', resolve);
      input.on('error', reject);
      // Once the reader has exited, nothing more will be read: stop waiting for the end of the input.
      running[0]!.done.then(
        () => {
          input.unpipe(first);
          input.destroy();
          resolve();
        },
        () => resolve(),
      );
    });
    input.pipe(first);
  }

  const last = running[running.length - 1]!.child.stdout!;
  let collected = '';
  let outputDone: Promise<void> = Promise.resolve();
  if (options.output) {
    const out = options.output;
    outputDone = new Promise<void>((resolve, reject) => {
      out.on('finish', resolve);
      out.on('error', reject);
    });
    last.pipe(out);
  } else {
    last.on('data', (chunk: Buffer) => {
      collected += chunk.toString('utf8');
    });
  }

  // The first failure stops every process at once, so nothing waits for the timeout.
  const watched = [...running.map((r) => r.done), inputDone, outputDone].map((p) =>
    p.catch((err: unknown) => {
      firstError ??= err;
      killAll();
      throw err;
    }),
  );
  const results = await Promise.allSettled(watched);
  // The cause is the step that failed first on its own: the next ones often fail only because their input
  // stopped (a wrong key makes age exit, then tar reads an empty archive). Steps we killed don't count, and
  // without a failed step (a missing input file) the first error stands.
  let cause = firstError;
  let causeOrder = Infinity;
  running.forEach((r, i) => {
    const result = results[i]!;
    if (result.status === 'rejected' && !killedByUs.has(r.child) && r.exitOrder() < causeOrder) {
      causeOrder = r.exitOrder();
      cause = result.reason;
    }
  });
  const failure = results.some((r) => r.status === 'rejected') ? classifyError(cause) : null;
  if (options.inspect) {
    // A timeout stays a timeout: the process was killed, its stderr says nothing about why.
    const judged =
      failure?.code === 'timeout' ? failure : options.inspect(running.map((r) => r.stderr()).join('\n'), failure);
    if (judged) throw judged;
    return collected;
  }
  if (failure) throw failure;
  return collected;
}
