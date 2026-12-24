import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/server/app';
import { loadConfig } from '../../src/server/config';
import { createLogger } from '../../src/server/logger';
import { APP_VERSION } from '../../src/server/version';

function makeApp(env: Record<string, string> = {}, readinessChecks = {}) {
  const staticDir = mkdtempSync(path.join(tmpdir(), 'spuntino-static-'));
  writeFileSync(path.join(staticDir, 'index.html'), '<!doctype html><title>Spuntino</title><div id="root"></div>');
  const config = loadConfig({ APP_BASE_URL: 'https://spuntino.test', STATIC_DIR: staticDir, ...env });
  return createApp({ config, logger: createLogger('silent'), readinessChecks });
}

describe('HTTP app', () => {
  it('GET /healthz is ok', async () => {
    const res = await makeApp().request('/healthz');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok' });
  });

  it('GET /readyz reports failing checks with 503', async () => {
    const ok = await makeApp({}, { database: async () => true }).request('/readyz');
    expect(ok.status).toBe(200);
    const ko = await makeApp(
      {},
      {
        database: async () => {
          throw new Error('down');
        },
      },
    ).request('/readyz');
    expect(ko.status).toBe(503);
    expect(await ko.json()).toEqual({ status: 'error', checks: { database: 'error' } });
  });

  it('GET /api/version returns the version and the version header', async () => {
    const res = await makeApp().request('/api/version');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ name: 'spuntino', version: APP_VERSION, releaseNotesUrl: null });
    expect(res.headers.get('X-App-Version')).toBe(APP_VERSION);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
  });

  it('GET /api/version links the notes of the installed release when the update check is on', async () => {
    const res = await makeApp({ UPDATE_CHECK_REPO: 'owner/app' }).request('/api/version');
    expect(((await res.json()) as { releaseNotesUrl: string }).releaseNotesUrl).toBe(
      `https://github.com/owner/app/releases/tag/v${APP_VERSION}`,
    );
  });

  it('unknown API routes return a JSON 404 with request id, never the SPA', async () => {
    const res = await makeApp().request('/api/nope');
    expect(res.status).toBe(404);
    const body = (await res.json()) as { error: { code: string; requestId?: string } };
    expect(body.error.code).toBe('not_found');
    expect(body.error.requestId).toBe(res.headers.get('X-Request-Id'));
  });

  it('serves the SPA for client routes, not cached', async () => {
    const res = await makeApp().request('/luoghi/123');
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('<div id="root">');
    expect(res.headers.get('Cache-Control')).toBe('no-cache');
  });

  it('a missing file under /assets is a 404, not the page of the app', async () => {
    const res = await makeApp().request('/assets/index-old.js');
    expect(res.status).toBe(404);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(await res.text()).not.toContain('<div id="root">');
  });

  it('sends security headers; HSTS only in production', async () => {
    const dev = await makeApp().request('/healthz');
    const csp = dev.headers.get('Content-Security-Policy') ?? '';
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    // Without a database the default (OpenStreetMap) tile origin is allowed for map images.
    expect(csp).toContain("img-src 'self' data: blob: https://tile.openstreetmap.org");
    expect(dev.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(dev.headers.get('Strict-Transport-Security')).toBeNull();
    const prod = await makeApp({
      NODE_ENV: 'production',
      DATABASE_URL: 'postgres:///x',
      APP_SECRET_KEY: 'BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=',
    }).request('/healthz');
    expect(prod.headers.get('Strict-Transport-Security')).toContain('max-age=');
  });
});
