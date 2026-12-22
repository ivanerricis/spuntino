import postgres from 'postgres';
import { createDatabase } from '../../../src/server/db/client';
import { runMigrations } from '../../../src/server/db/migrate';

export const testDatabaseUrl = process.env.TEST_DATABASE_URL;
if (process.env.CI && !testDatabaseUrl) throw new Error('TEST_DATABASE_URL is required in CI');

/**
 * The auth suites use their own database (<name>_auth_test) so they never collide with db.test.ts,
 * which drops the schema of TEST_DATABASE_URL while Vitest runs the files in parallel.
 * Nothing is ever wiped here: every test creates users with random names.
 */
export function authDatabaseUrl(url: string, suffix = 'auth'): string {
  const u = new URL(url);
  const name = u.pathname.slice(1);
  if (!name.endsWith('_test')) throw new Error(`Refusing to use "${name}": name must end in _test`);
  u.pathname = `/${name.slice(0, -'_test'.length)}_${suffix}_test`;
  return u.toString();
}

/** `suffix`: suites that change global rows (the SMTP settings) get a database of their own. */
export async function setupAuthDatabase(max = 3, suffix = 'auth') {
  const target = authDatabaseUrl(testDatabaseUrl!, suffix);
  const dbName = new URL(target).pathname.slice(1);
  const admin = postgres(testDatabaseUrl!, { max: 1, onnotice: () => {} });
  try {
    // Parallel files race on CREATE DATABASE: serialize with an advisory lock.
    await admin`select pg_advisory_lock(hashtext('spuntino:test:create-auth-db'))`;
    const exists = await admin`select 1 from pg_database where datname = ${dbName}`;
    if (exists.length === 0) await admin.unsafe(`CREATE DATABASE "${dbName}"`);
    await admin`select pg_advisory_unlock(hashtext('spuntino:test:create-auth-db'))`;
  } finally {
    await admin.end();
  }
  await runMigrations(target);
  return createDatabase(target, { max });
}
