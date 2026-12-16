import { fileURLToPath, URL } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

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
      include: ['src/**/*.{ts,tsx}'],
      exclude: [
        'src/client/components/ui/**',
        'src/cli/**',
        'src/**/*.test.{ts,tsx}',
        'src/client/main.tsx',
        'src/server/main.ts',
      ],
      // Fase 1: soglie di base. Saliranno all'85% su auth/authz/backup quando quei moduli esisteranno.
      thresholds: { lines: 70, functions: 70, branches: 60, statements: 70 },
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
        test: { name: 'integration', environment: 'node', include: ['tests/integration/**/*.test.ts'] },
      },
    ],
  },
});
