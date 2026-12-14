import { defineConfig, devices } from '@playwright/test';

const PORT = 4173;
// Reserved .test-style host is not resolvable, so e2e uses loopback; the domain still comes only from env.
const BASE_URL = `http://127.0.0.1:${PORT}`;

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: { baseURL: BASE_URL, trace: 'retain-on-failure', locale: 'it-IT' },
  projects: [
    { name: 'desktop-chromium', use: { ...devices['Desktop Chrome'], locale: 'it-IT' } },
    { name: 'mobile-chromium', use: { ...devices['Pixel 7'], locale: 'it-IT' } },
  ],
  webServer: {
    command: 'node dist/server/main.js',
    url: `${BASE_URL}/healthz`,
    reuseExistingServer: !process.env.CI,
    env: { APP_BASE_URL: BASE_URL, PORT: String(PORT), NODE_ENV: 'test', LOG_LEVEL: 'warn', STATIC_DIR: 'dist/client' },
  },
});
