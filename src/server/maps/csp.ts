import { eq } from 'drizzle-orm';
import type { Database } from '../db/client';
import { appSettings } from '../db/schema';

export const DEFAULT_TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
export const CSP_SETTINGS_TTL_MS = 60_000;

/** Origin of a tile URL template for CSP img-src. "{s}" subdomains become a wildcard; anything odd is refused. */
export function tileOrigin(template: string): string | null {
  const m = /^(https?):\/\/([A-Za-z0-9{}.*-]+)(:\d{1,5})?(?:\/|$)/.exec(template);
  if (!m) return null;
  const host = m[2]!.replace(/\{s\}/g, '*');
  if (!/^(\*\.)?[A-Za-z0-9.-]+$/.test(host)) return null;
  return `${m[1]}://${host}${m[3] ?? ''}`;
}

export interface CspOptions {
  db?: Database | undefined;
  /** Milliseconds clock for the cache (injectable). */
  clock?: () => number;
}

/** Builds the CSP header; the tile origin comes from app_settings and is cached for 60 s. */
export function createCspProvider({ db, clock = Date.now }: CspOptions) {
  let origin = tileOrigin(DEFAULT_TILE_URL)!;
  let loadedAt = Number.NEGATIVE_INFINITY;
  let loading: Promise<void> | null = null;

  async function refresh() {
    if (!db) return;
    try {
      const [row] = await db.select({ url: appSettings.mapTileUrl }).from(appSettings).where(eq(appSettings.id, 1));
      origin = (row && tileOrigin(row.url)) || tileOrigin(DEFAULT_TILE_URL)!;
    } catch {
      // keep the previous value: a database hiccup must not break every page
    }
    loadedAt = clock();
  }

  return async function csp(): Promise<string> {
    if (db && clock() - loadedAt >= CSP_SETTINGS_TTL_MS) {
      loading ??= refresh().finally(() => {
        loading = null;
      });
      await loading;
    }
    return [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      `img-src 'self' data: blob: ${origin}`,
      "font-src 'self'",
      "connect-src 'self'",
      "manifest-src 'self'",
      "worker-src 'self'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'",
    ].join('; ');
  };
}
