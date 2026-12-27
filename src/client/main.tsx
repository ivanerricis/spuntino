import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app';
import { initI18n } from './i18n';
import { cleanUpCopy } from './lib/offline';
import { watchPreferences } from './lib/preferences';
import { registerServiceWorker, watchInstall } from './lib/pwa';
import { watchTyping } from './lib/unsaved';
import './styles/index.css';

initI18n();
watchPreferences();
watchInstall();
watchTyping();
cleanUpCopy();
// Only the production build has a service worker (vite-plugin-pwa); in development Vite serves the files.
if (import.meta.env.PROD) void registerServiceWorker().catch(() => undefined);

const root = document.getElementById('root');
if (!root) throw new Error('#root mancante in index.html');

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
