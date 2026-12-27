import { readFileSync } from 'node:fs';
import { fileURLToPath, URL } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { isPageLoad, pageFromNetwork } from './scripts/sw-navigation';
import { isPhoto, photoFromCopy } from './scripts/sw-photos';

const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

// The public domain is never configured here: it comes from APP_BASE_URL on the server at runtime.
export default defineConfig(({ mode }) => {
  // Dev proxy follows PORT from .env, so a busy port 3000 only needs one change.
  const env = loadEnv(mode, process.cwd(), '');
  const api = `http://127.0.0.1:${env.PORT ?? '3000'}`;
  return {
    plugins: [
      react(),
      tailwindcss(),
      // Service worker and manifest (production builds only). Paths are relative: no domain anywhere.
      VitePWA({
        strategies: 'generateSW',
        registerType: 'prompt',
        injectRegister: false, // registered by src/client/lib/pwa.ts
        manifest: {
          id: '/',
          name: 'Spuntino',
          short_name: 'Spuntino',
          description: 'I tuoi posti, assaggiati e da assaggiare.',
          lang: 'it',
          start_url: '/',
          scope: '/',
          display: 'standalone',
          theme_color: '#FEF9F5',
          background_color: '#FEF9F5',
          icons: [
            { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
            { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
            { src: '/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          ],
          // Long press on the icon.
          shortcuts: [
            {
              name: 'Aggiungi un luogo',
              short_name: 'Aggiungi',
              url: '/aggiungi',
              icons: [{ src: '/icon-192.png', sizes: '192x192', type: 'image/png' }],
            },
            {
              name: 'Da visitare',
              url: '/da-visitare',
              icons: [{ src: '/icon-192.png', sizes: '192x192', type: 'image/png' }],
            },
          ],
          // "Condividi" in another app (Android and Chromium on computers): read by src/client/lib/shared-place.ts.
          share_target: {
            action: '/aggiungi',
            method: 'GET',
            params: { title: 'title', text: 'text', url: 'url' },
          },
        },
        workbox: {
          // The app shell only: API answers are never cached here. The copy for reading without a connection is
          // made by the page, only for who switches it on (src/client/lib/offline.ts).
          globPatterns: ['**/*.{js,css,html,svg,png,ico,woff2}'],
          // Page loads ask the network first (fresh headers), so no precache route for them: neither the
          // fallback nor "/" as index.html. See scripts/sw-navigation.ts.
          navigateFallback: null,
          directoryIndex: null,
          cleanupOutdatedCaches: true,
          runtimeCaching: [
            { urlPattern: isPageLoad, handler: pageFromNetwork },
            { urlPattern: isPhoto, handler: photoFromCopy },
          ],
        },
      }),
    ],
    define: { __APP_VERSION__: JSON.stringify(version) },
    resolve: {
      alias: {
        '@': fileURLToPath(new URL('./src/client', import.meta.url)),
        '@shared': fileURLToPath(new URL('./src/shared', import.meta.url)),
      },
    },
    build: {
      outDir: 'dist/client',
      emptyOutDir: true,
      sourcemap: true,
    },
    server: {
      port: 5173,
      proxy: {
        '/api': api,
        '/healthz': api,
        '/readyz': api,
      },
    },
  };
});
