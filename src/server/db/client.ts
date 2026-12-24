import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema';

export type Database = ReturnType<typeof createDatabase>['db'];

/**
 * One small pool for the whole process: the LXC is sized for ~512 MB and PostgreSQL allows 20 connections.
 * In production the URL points to the Unix socket with peer auth, e.g. postgres:///spuntino?host=/run/postgresql
 */
export function createDatabase(url: string, options: { max?: number } = {}) {
  const sql = postgres(url, {
    max: options.max ?? 5,
    idle_timeout: 60,
    connect_timeout: 10,
    onnotice: () => {},
    connection: { application_name: 'spuntino' },
  });
  const db = drizzle(sql, { schema, casing: 'snake_case' });
  return {
    db,
    sql,
    /** Readiness probe: true when a trivial query answers within timeoutMs. Never throws, never hangs. */
    async ping(timeoutMs = 2000): Promise<boolean> {
      const query = sql`select 1`;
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
    close: () => sql.end({ timeout: 5 }),
  };
}
