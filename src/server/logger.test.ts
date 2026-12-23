import { Writable } from 'node:stream';
import { DrizzleQueryError } from 'drizzle-orm/errors';
import postgres from 'postgres';
import { describe, expect, it } from 'vitest';
import { classifyError } from './backup/tools';
import { createLogger } from './logger';

function capture() {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk, _enc, cb) {
      lines.push(String(chunk));
      cb();
    },
  });
  return { lines, logger: createLogger('info', stream) };
}

describe('logger redaction', () => {
  it('never writes passwords, 2FA codes, tokens, SMB or cloud secrets', () => {
    const { lines, logger } = capture();
    logger.info(
      {
        password: 'hunter2-segreta',
        body: { totp: '123456', totpCode: '999111', recoveryCode: 'ABCD-EFGH', smbPassword: 'nas-pass' },
        req: { headers: { cookie: '__Host-session=abc', authorization: 'Bearer xyz' } },
        token: 'tok-123',
        config: '[r] token = rclone-token',
        destination: { config: 'secret_access_key = s3-secret' },
        pass: 'smtp-top',
        auth: { pass: 'smtp-auth' },
        options: { auth: { pass: 'smtp-nested' } },
      },
      'test',
    );
    const out = lines.join('');
    for (const secret of [
      'hunter2-segreta',
      '123456',
      'ABCD-EFGH',
      'nas-pass',
      '__Host-session=abc',
      'Bearer xyz',
      'tok-123',
      'rclone-token',
      's3-secret',
      'smtp-top',
      'smtp-auth',
      'smtp-nested',
    ]) {
      expect(out).not.toContain(secret);
    }
    expect(out).toContain('[redacted]');
  });

  it('keeps error codes visible for debugging', () => {
    const { lines, logger } = capture();
    const err = Object.assign(new Error('duplicate key'), { code: '23505' });
    logger.error({ err, body: { totpCode: '654321' } }, 'db error');
    const out = lines.join('');
    expect(out).toContain('23505');
    expect(out).not.toContain('654321');
  });
});

describe('database errors in the logs', () => {
  const QUERY = 'insert into "users" ("email", "password_hash") values ($1, $2)';
  // A value made to look like a stack line: it must not survive the stack filtering.
  const PARAMS = ['mario@example.test', '$argon2id$leak', '\n    at SECRET-FRAME'];
  const pgError = () =>
    Object.assign(new postgres.PostgresError('duplicate key value violates "mario@example.test"'), {
      severity: 'ERROR',
      code: '23505',
      detail: 'Key (email)=(mario@example.test) already exists.',
      where: 'row with $argon2id$leak',
      constraint_name: 'users_email_unique',
      table_name: 'users',
      schema_name: 'public',
    });
  const queryError = () => new DrizzleQueryError(QUERY, PARAMS, pgError());
  const DB_MESSAGE = 'database error (details omitted)';

  const expectClean = (out: string) => {
    for (const secret of ['mario@', 'argon2', 'SECRET-FRAME', 'insert into', 'duplicate key', 'already exists']) {
      expect(out).not.toContain(secret);
    }
  };
  const logged = (log: (logger: ReturnType<typeof createLogger>) => void) => {
    const { lines, logger } = capture();
    log(logger);
    const out = lines.join('');
    expectClean(out);
    return JSON.parse(out) as { msg: string; err: Record<string, unknown> };
  };

  it('keeps the SQLSTATE, the constraint and the stack frames of a failed query, never its values', () => {
    const error = queryError();
    expect(error.stack).toContain('mario@example.test');
    const { err } = logged((l) => l.error({ err: error }, 'unhandled error'));
    expect(err).toMatchObject({
      type: 'DrizzleQueryError',
      code: '23505',
      constraint_name: 'users_email_unique',
      table_name: 'users',
      schema_name: 'public',
    });
    expect(err.stack).toMatch(/^\s+at /);
  });

  it('does not copy the message when a log call has none', () => {
    expect(logged((l) => l.error({ err: queryError() })).msg).toBe('database error (details omitted)');
    logged((l) => l.error(queryError()));
    logged((l) => l.error(pgError()));
  });

  it('covers wrapped errors, aggregates, properties and cycles', () => {
    const wrapped = new Error(`import failed: ${queryError().message}`, { cause: queryError() });
    expect(logged((l) => l.error({ err: wrapped }, 'x')).err.code).toBe('23505');
    const aggregate = new AggregateError([new Error('ok'), queryError()], 'all failed');
    logged((l) => l.warn({ err: aggregate }, 'x'));
    logged((l) => l.warn({ err: Object.assign(new Error('boom'), { reason: queryError() }) }, 'x'));
    const loop = pgError() as Error;
    loop.cause = loop;
    logged((l) => l.error({ err: loop }, 'x'));
    const refused = new AggregateError(
      [Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' })],
      '',
    );
    expect(logged((l) => l.error({ err: new DrizzleQueryError(QUERY, PARAMS, refused) }, 'x')).err.code).toBe(
      'ECONNREFUSED',
    );
  });

  it('copes with database errors that carry no code, stack or message', () => {
    const bare = { name: 'PostgresError', detail: 'Key (email)=(mario@example.test)' };
    expect(logged((l) => l.error({ err: bare }, 'x')).err).toEqual({ type: 'Object', message: DB_MESSAGE });
    // A stack that does not contain the message cannot be cut safely: it is left out.
    const rewritten = Object.assign(pgError(), { stack: 'PostgresError: mario@example.test\n    at somewhere' });
    expect(logged((l) => l.error({ err: rewritten }, 'x')).err.stack).toBeUndefined();
    const silent = Object.assign(new postgres.PostgresError(''), { code: undefined });
    expect(classifyError(silent).detail).toBe(DB_MESSAGE);
  });

  it('leaves other errors as pino writes them, causes included', () => {
    const { lines, logger } = capture();
    logger.error({ err: new Error('outer', { cause: new Error('inner') }) }, 'x');
    expect(lines.join('')).toContain('outer: inner');
  });

  it('keeps them out of the backup error detail too', () => {
    const { code, detail } = classifyError(queryError());
    expect([code, detail]).toEqual(['unknown', 'database error (details omitted), 23505']);
  });
});
