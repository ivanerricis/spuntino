import { fileURLToPath, URL } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';
import { loadTestEnv } from './scripts/test-env';

// Before the workers start: they inherit the variables.
loadTestEnv();

const alias = {
  '@': fileURLToPath(new URL('./src/client', import.meta.url)),
  '@shared': fileURLToPath(new URL('./src/shared', import.meta.url)),
};

export default defineConfig({
  resolve: { alias },
  define: { __APP_VERSION__: JSON.stringify('0.0.0-test') },
  test: {
    coverage: {
      provider: 'v8',
      // lcov for Codecov (uploaded by CI), html for reading it locally.
      reporter: ['text', 'html', 'lcov'],
      include: ['src/**/*.{ts,tsx}'],
      exclude: [
        'src/client/components/ui/**',
        'src/cli/**',
        'src/**/*.test.{ts,tsx}',
        'src/client/main.tsx',
        'src/server/main.ts',
      ],
      // Fase 1: soglie di base. Saliranno all'85% su auth/authz/backup quando quei moduli esisteranno.
      // Floors a little under the current values, so a drop fails CI (docs/analisi.md §18: 85% on auth, authz, backup).
      thresholds: {
        lines: 85,
        functions: 78,
        branches: 74,
        statements: 84,
        'src/server/auth/**': { lines: 95, functions: 95, branches: 85, statements: 95 },
        'src/server/authz/**': { lines: 95, functions: 95, branches: 90, statements: 95 },
        'src/server/backup/**': { lines: 85, functions: 85, branches: 70, statements: 85 },
      },
    },
    projects: [
      {
        resolve: { alias },
        test: {
          name: 'unit',
          environment: 'node',
          include: ['src/{server,shared,cli}/**/*.test.ts', 'scripts/**/*.test.ts'],
        },
      },
      {
        plugins: [react()],
        resolve: { alias },
        define: { __APP_VERSION__: JSON.stringify('0.0.0-test') },
        test: {
          name: 'dom',
          environment: 'jsdom',
          include: ['src/client/**/*.test.{ts,tsx}'],
          setupFiles: ['./src/client/test-setup.ts'],
          // Whole-app renders with user-event typing are slow when every project runs in parallel.
          testTimeout: 15_000,
        },
      },
      {
        resolve: { alias },
        test: {
          name: 'integration',
          environment: 'node',
          include: ['tests/integration/**/*.test.ts'],
          globalSetup: ['./tests/integration/global-setup.ts'],
        },
      },
    ],
  },
});
