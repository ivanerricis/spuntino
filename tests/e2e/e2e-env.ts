import { randomBytes } from 'node:crypto';

/**
 * The e2e server runs against its own database (<name>_e2e), derived from TEST_DATABASE_URL,
 * so it never touches the dev data or the integration suites.
 */
export function e2eDatabaseUrl(): string {
  const base = process.env.TEST_DATABASE_URL;
  if (!base) throw new Error('TEST_DATABASE_URL is required for the e2e tests (see .env.example)');
  const u = new URL(base);
  const name = u.pathname.slice(1);
  if (!name.endsWith('_test')) throw new Error(`Refusing to use "${name}": name must end in _test`);
  u.pathname = `/${name.slice(0, -'_test'.length)}_e2e`;
  return u.toString();
}

export const E2E_PORT = 4174;
export const E2E_BASE_URL = `http://127.0.0.1:${E2E_PORT}`;
export const E2E_USER = 'e2e.user';
export const E2E_PASSWORD = 'pizza margherita sul lungomare';
export const STORAGE_STATE = 'tests/e2e/.auth/user.json';
export const E2E_ADMIN = 'e2e.admin';
export const E2E_ADMIN_PASSWORD = 'gelato al pistacchio in piazza';
export const ADMIN_STORAGE_STATE = 'tests/e2e/.auth/admin.json';
/** One key per run is enough: the e2e server and its data are throwaway. */
export const E2E_SECRET_KEY = (process.env.E2E_SECRET_KEY ??= randomBytes(32).toString('base64'));
