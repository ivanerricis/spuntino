import { DrizzleQueryError } from 'drizzle-orm/errors';
import pino, { type Logger } from 'pino';

/**
 * Paths that must never reach the logs. Covers credentials, 2FA codes, session tokens, SMB and cloud secrets.
 * Wildcards reach one level only: the real rule is NEVER log request bodies or whole user objects,
 * log explicit fields instead. Generic names such as `code` are not redacted on purpose, so error codes
 * (ENOENT, Postgres 23505...) stay visible. Tested in logger.test.ts: add a test when adding a path.
 */
export const REDACT_PATHS = [
  'password',
  '*.password',
  'newPassword',
  '*.newPassword',
  'currentPassword',
  '*.currentPassword',
  'totp',
  '*.totp',
  'totpCode',
  '*.totpCode',
  'recoveryCode',
  '*.recoveryCode',
  'token',
  '*.token',
  'secret',
  '*.secret',
  'smbPassword',
  '*.smbPassword',
  // Cloud destinations: the pasted rclone configuration holds tokens and keys.
  'config',
  '*.config',
  // SMTP credentials (nodemailer calls the password `pass`).
  'pass',
  '*.pass',
  '*.auth.pass',
  'req.headers.cookie',
  'req.headers.authorization',
  'res.headers["set-cookie"]',
  'headers.cookie',
  'headers.authorization',
];

type Fields = Record<string, unknown>;

const DB_MESSAGE = 'database error (details omitted)';
/** What Postgres tells about an error without quoting any value. */
const DB_FIELDS = ['constraint_name', 'table_name', 'column_name', 'schema_name'] as const;

/** Drizzle and postgres.js errors carry the query and its parameters, or values of the row. */
function isDatabaseError(e: Fields): boolean {
  return (
    e instanceof DrizzleQueryError ||
    e.name === 'PostgresError' ||
    (typeof e.severity === 'string' && typeof e.code === 'string') ||
    (typeof e.query === 'string' && ('params' in e || 'parameters' in e))
  );
}

/** The error and everything it leads to: causes, AggregateError members, errors kept in a property. */
function errorGraph(err: unknown): Fields[] {
  const found = new Set<Fields>();
  const visit = (value: unknown) => {
    if (typeof value !== 'object' || value === null || found.has(value as Fields)) return;
    const e = value as Fields;
    found.add(e);
    visit(e.cause);
    if (Array.isArray(e.errors)) e.errors.forEach(visit);
    for (const v of Object.values(e)) if (v instanceof Error) visit(v);
  };
  visit(err);
  return [...found];
}

const errorCode = (graph: Fields[]) =>
  graph.map((e) => e.code).find((c): c is string => typeof c === 'string' && /^[A-Z0-9_]{1,40}$/.test(c));

/** Only the "at …" lines after the message: a multi-line message could imitate one. */
function stackFrames(e: Fields): string | undefined {
  if (typeof e.stack !== 'string') return undefined;
  const message = typeof e.message === 'string' ? e.message : '';
  const start = e.stack.indexOf(message);
  if (start < 0) return undefined;
  const lines = e.stack.slice(start + message.length).split('\n');
  return lines.filter((line) => /^\s+at /.test(line)).join('\n');
}

/** A text safe to log when the error involves the database, else null. */
export function databaseErrorSummary(err: unknown): string | null {
  const graph = errorGraph(err);
  if (!graph.some(isDatabaseError)) return null;
  const code = errorCode(graph);
  return code ? `${DB_MESSAGE}, ${code}` : DB_MESSAGE;
}

/** pino's standard serializer, except for database errors: no message, query, parameters or detail. */
function serializeError(err: unknown): unknown {
  const graph = errorGraph(err);
  if (!graph.some(isDatabaseError)) return pino.stdSerializers.err(err as Error);
  const top = graph[0]!;
  const out: Fields = {
    type: (top.constructor as { name?: string } | undefined)?.name ?? 'Error',
    message: DB_MESSAGE,
    code: errorCode(graph),
    stack: stackFrames(top),
  };
  for (const field of DB_FIELDS) out[field] = graph.map((e) => e[field]).find((v) => typeof v === 'string');
  return out;
}

export function createLogger(level: string, destination?: pino.DestinationStream): Logger {
  return pino(
    {
      level,
      base: { app: 'spuntino' },
      redact: { paths: REDACT_PATHS, censor: '[redacted]' },
      serializers: { err: serializeError },
      hooks: {
        // Without a message pino copies the error's own one into `msg`, past the serializer.
        logMethod(args, method) {
          const [first, message] = args as unknown[];
          const err = first instanceof Error ? first : (first as { err?: unknown } | null)?.err;
          if (message === undefined && databaseErrorSummary(err)) {
            return method.apply(this, [first as object, DB_MESSAGE]);
          }
          return method.apply(this, args);
        },
      },
      timestamp: pino.stdTimeFunctions.isoTime,
    },
    destination,
  );
}
