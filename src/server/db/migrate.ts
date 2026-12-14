import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';

/** The drizzle/ folder sits next to package.json both in the repo and in a release artefact. */
export function findMigrationsDir(from: string = dirname(fileURLToPath(import.meta.url))): string {
  let dir = from;
  for (;;) {
    if (existsSync(join(dir, 'package.json')) && existsSync(join(dir, 'drizzle', 'meta', '_journal.json'))) {
      return join(dir, 'drizzle');
    }
    const parent = dirname(dir);
    if (parent === dir) throw new Error('Cartella delle migrazioni "drizzle/" non trovata');
    dir = parent;
  }
}

/**
 * Applies pending migrations inside a session-level advisory lock, so two processes
 * (app start and CLI) can never migrate at the same time. Forward-only.
 */
export async function runMigrations(url: string, migrationsFolder: string = findMigrationsDir()): Promise<void> {
  const sql = postgres(url, { max: 1, onnotice: () => {} });
  try {
    await sql`select pg_advisory_lock(hashtext('spuntino:migrate'))`;
    await migrate(drizzle(sql), { migrationsFolder, migrationsSchema: 'drizzle' });
  } finally {
    await sql`select pg_advisory_unlock(hashtext('spuntino:migrate'))`.catch(() => {});
    await sql.end({ timeout: 5 });
  }
}
