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
/** CI runs one project on another address (E2E_HOST): the app must work behind any APP_BASE_URL. */
export const E2E_BASE_URL = `http://${process.env.E2E_HOST ?? '127.0.0.1'}:${E2E_PORT}`;
export const E2E_USER = 'e2e.user';
export const E2E_PASSWORD = 'pizza margherita sul lungomare';
export const E2E_EMAIL = `${E2E_USER}@example.test`;
export const STORAGE_STATE = 'tests/e2e/.auth/user.json';
export const E2E_ADMIN = 'e2e.admin';
export const E2E_ADMIN_PASSWORD = 'gelato al pistacchio in piazza';
export const ADMIN_STORAGE_STATE = 'tests/e2e/.auth/admin.json';
export const E2E_ADMIN_EMAIL = `${E2E_ADMIN}@example.test`;
/**
 * Accounts without an email address, stopped at the add_email step (not signed in by global-setup).
 * One per Playwright project, because they run in parallel and each uses its account up.
 */
export const E2E_NOEMAIL_USERS: Record<string, string> = {
  'desktop-chromium': 'e2e.noemail.desktop',
  'mobile-chromium': 'e2e.noemail.mobile',
  'mobile-webkit': 'e2e.noemail.webkit',
};
export const E2E_NOEMAIL_PASSWORD = 'focaccia calda appena sfornata';
/** Test mail server (compose.dev.yaml and CI): SMTP on MAILPIT_SMTP_PORT, messages read from MAILPIT_API. */
export const MAILPIT_HOST = '127.0.0.1';
export const MAILPIT_SMTP_PORT = 1026;
export const MAILPIT_API = 'http://127.0.0.1:8026';
export const E2E_MAIL_FROM = 'noreply@example.test';
/** One key per run is enough: the e2e server and its data are throwaway. */
export const E2E_SECRET_KEY = (process.env.E2E_SECRET_KEY ??= randomBytes(32).toString('base64'));
/**
 * The fake S3 of the cloud destination test (`pnpm cloud:up`): with rclone in its container the values are
 * those of compose.dev.yaml, reached through the compose network. CI sets both variables itself; without
 * them the test is skipped.
 */
if (process.env.RCLONE_TOOLS_DOCKER) {
  process.env.CLOUD_TEST_PATH ??= 'spuntino-test/e2e';
  process.env.CLOUD_TEST_CONFIG ??= [
    '[spuntino]',
    'type = s3',
    'provider = Minio',
    'access_key_id = spuntino',
    'secret_access_key = spuntino-dev-only',
    'endpoint = http://minio:9000',
  ].join('\n');
}
