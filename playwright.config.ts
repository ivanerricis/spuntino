import { defineConfig, devices } from '@playwright/test';
import { loadTestEnv } from './scripts/test-env';
import { E2E_BASE_URL, E2E_PORT, E2E_SECRET_KEY, STORAGE_STATE, e2eDatabaseUrl } from './tests/e2e/e2e-env';

loadTestEnv();

// Loopback, not a .test host (not resolvable); the domain still reaches the app only through APP_BASE_URL.
export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  globalSetup: './tests/e2e/global-setup.ts',
  use: { baseURL: E2E_BASE_URL, trace: 'retain-on-failure', locale: 'it-IT', storageState: STORAGE_STATE },
  projects: [
    { name: 'desktop-chromium', use: { ...devices['Desktop Chrome'], locale: 'it-IT' } },
    { name: 'mobile-chromium', use: { ...devices['Pixel 7'], locale: 'it-IT' } },
    // The engine of every browser on iPhone and iPad. Slower than Chromium to open a page.
    { name: 'mobile-webkit', timeout: 90_000, use: { ...devices['iPhone 15'], locale: 'it-IT' } },
  ],
  webServer: {
    command: 'node tests/e2e/prepare-db.mjs && node dist/server/main.js',
    url: `${E2E_BASE_URL}/healthz`,
    // Never reuse: a server started by hand would have another database and secret key.
    reuseExistingServer: false,
    env: {
      APP_BASE_URL: E2E_BASE_URL,
      PORT: String(E2E_PORT),
      NODE_ENV: 'test',
      LOG_LEVEL: 'warn',
      STATIC_DIR: 'dist/client',
      DATABASE_URL: e2eDatabaseUrl(),
      TEST_DATABASE_URL: process.env.TEST_DATABASE_URL ?? '',
      APP_SECRET_KEY: E2E_SECRET_KEY,
      HIBP_ENABLED: 'false',
      BACKUP_DIR: 'test-results/e2e-backups',
      UPLOADS_DIR: 'test-results/e2e-uploads',
      // Development machines without the PostgreSQL 17 client run pg_dump in the dev container (CI installs it).
      ...(process.env.PG_TOOLS_DOCKER ? { PG_TOOLS_DOCKER: process.env.PG_TOOLS_DOCKER } : {}),
      // Same for smbclient: inside the test Samba container on Windows (CI installs it).
      ...(process.env.SMB_TOOLS_DOCKER ? { SMB_TOOLS_DOCKER: process.env.SMB_TOOLS_DOCKER } : {}),
      // And for rclone (the cloud destinations), inside the rclone container of `pnpm cloud:up`.
      ...(process.env.RCLONE_TOOLS_DOCKER ? { RCLONE_TOOLS_DOCKER: process.env.RCLONE_TOOLS_DOCKER } : {}),
    },
  },
});
