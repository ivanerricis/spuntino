import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema';

/**
 * How long one statement of the web server may take, waiting for a lock included. The pool is small: without a limit a
 * few stuck queries would stop the whole app. Imports lift it for their own transaction (withoutTimeLimit); backups,
 * restores and migrations use connections of their own.
 */
export const STATEMENT_TIMEOUT_MS = 30_000;

export type Database = ReturnType<typeof createDatabase>['db'];

/**
 * One small pool for the whole process: the LXC is sized for ~512 MB and PostgreSQL allows 20 connections.
 * In production the URL points to the Unix socket with peer auth, e.g. postgres:///spuntino?host=/run/postgresql
 */
export function createDatabase(url: string, options: { max?: number; statementTimeoutMs?: number } = {}) {
  const client = postgres(url, {
    max: options.max ?? 5,
    idle_timeout: 60,
    connect_timeout: 10,
    onnotice: () => {},
    connection: {
      application_name: 'spuntino',
      ...(options.statementTimeoutMs ? { statement_timeout: options.statementTimeoutMs } : {}),
    },
  });
  const db = drizzle(client, { schema, casing: 'snake_case' });
  return {
    db,
    sql: client,
    /** Readiness probe: true when a trivial query answers within timeoutMs. Never throws, never hangs. */
    async ping(timeoutMs = 2000): Promise<boolean> {
      const query = client`select 1`;
      let timer: NodeJS.Timeout | undefined;
      const timeout = new Promise<false>((resolve) => {
        timer = setTimeout(() => {
          void query.cancel();
          resolve(false);
        }, timeoutMs);
      });
      try {
        return await Promise.race([query.then(() => true as const), timeout]);
      } catch {
        return false;
      } finally {
        clearTimeout(timer);
      }
    },
    close: () => client.end({ timeout: 5 }),
  };
}

/** Lifts the time limit for the rest of a transaction that is long by nature. */
export async function withoutTimeLimit(tx: Pick<Database, 'execute'>): Promise<void> {
  await tx.execute(sql`set local statement_timeout = 0`);
}
