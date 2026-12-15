import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import {
  geocodeQuery,
  reverseGeocodeQuery,
  type GeocodeResponse,
  type GeocodeResult,
  type MapConfig,
  type ReverseGeocodeResponse,
} from '@shared/profile';
import { requireAuth } from '../authz/middleware';
import type { AuthDeps } from '../auth/context';
import type { FetchLike } from '../auth/hibp';
import { appSettings, userPreferences } from '../db/schema';
import type { AppEnv } from '../http/env';
import { ApiException } from '../http/errors';
import { parseQuery } from '../http/validate';
import { normalizeForSearch } from '../text';
import { APP_VERSION } from '../version';

export const GEOCODE_GLOBAL_INTERVAL_MS = 1000;
export const GEOCODE_USER_LIMIT = 20;
export const GEOCODE_USER_WINDOW_MS = 60_000;
export const GEOCODE_CACHE_MAX = 500;
export const GEOCODE_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
export const GEOCODE_TIMEOUT_MS = 5000;

export interface MapsDeps extends AuthDeps {
  /** HTTP client for the geocoder, injectable for tests. */
  geocodeFetch: FetchLike;
}

interface NominatimItem {
  name?: unknown;
  category?: unknown;
  type?: unknown;
  extratags?: Record<string, unknown> | null;
  display_name?: unknown;
  lat?: unknown;
  lon?: unknown;
  address?: Record<string, unknown>;
}

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null);

export function mapNominatim(raw: unknown): GeocodeResult[] {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) raw = [raw]; // /reverse answers one object
  if (!Array.isArray(raw)) return [];
  const out: GeocodeResult[] = [];
  for (const item of raw as NominatimItem[]) {
    const label = str(item?.display_name);
    const lat = Number(item?.lat);
    const lng = Number(item?.lon);
    if (!label || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    if (Math.abs(lat) > 90 || Math.abs(lng) > 180) continue;
    const a = item.address ?? {};
    const road = str(a.road);
    const number = str(a.house_number);
    out.push({
      label,
      name: str(item.name),
      kind: str(item.category) && str(item.type) ? `${str(item.category)}:${str(item.type)}` : null,
      cuisine: str(item.extratags?.cuisine)?.split(';')[0]?.trim() ?? null,
      lat,
      lng,
      city: str(a.city) ?? str(a.town) ?? str(a.village) ?? str(a.municipality),
      address: road ? (number ? `${road} ${number}` : road) : null,
    });
  }
  return out;
}

export function createMapRoutes(deps: MapsDeps) {
  const { db, now, config, geocodeFetch } = deps;
  const r = new Hono<AppEnv>();

  const settings = async () => {
    const [row] = await db.select().from(appSettings).where(eq(appSettings.id, 1));
    return row;
  };

  r.get('/map/config', requireAuth, async (c) => {
    const s = await settings();
    return c.json<MapConfig>({
      tileUrl: s?.mapTileUrl ?? 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
      attribution: s?.mapAttribution ?? '© OpenStreetMap contributors',
      geocodingEnabled: s?.geocodingEnabled ?? true,
    });
  });

  const cache = new Map<string, { at: number; results: GeocodeResult[] }>();
  const userHits = new Map<string, number[]>();
  let lastUpstreamAt = Number.NEGATIVE_INFINITY;

  /**
   * Shared path of forward and reverse lookups: per-user limit, cache (LRU, 24 h), one upstream call per
   * second for the whole instance, 5 s timeout. Nominatim's usage policy asks for exactly this.
   */
  const lookup = async (userId: string, cacheKey: string, upstreamPath: string): Promise<GeocodeResult[]> => {
    const s = await settings();
    if (!s?.geocodingEnabled) throw new ApiException(404, 'not_found');

    const t = now().getTime();
    const hits = (userHits.get(userId) ?? []).filter((h) => t - h < GEOCODE_USER_WINDOW_MS);
    if (hits.length >= GEOCODE_USER_LIMIT) {
      const retryAfter = Math.max(1, Math.ceil((hits[0]! + GEOCODE_USER_WINDOW_MS - t) / 1000));
      userHits.set(userId, hits);
      throw new ApiException(429, 'rate_limited', { retryAfter });
    }
    hits.push(t);
    userHits.set(userId, hits);

    const [prefs] = await db
      .select({ locale: userPreferences.locale })
      .from(userPreferences)
      .where(eq(userPreferences.userId, userId));
    const lang = prefs?.locale === 'en' ? 'en' : 'it';
    const key = `${lang}|${cacheKey}`;
    const cached = cache.get(key);
    if (cached && t - cached.at < GEOCODE_CACHE_TTL_MS) {
      cache.delete(key);
      cache.set(key, cached); // most recently used last
      return cached.results;
    }

    if (t - lastUpstreamAt < GEOCODE_GLOBAL_INTERVAL_MS) throw new ApiException(429, 'rate_limited', { retryAfter: 1 });
    lastUpstreamAt = t;

    let results: GeocodeResult[];
    try {
      const res = await geocodeFetch(`${s.geocoderUrl.replace(/\/+$/, '')}${upstreamPath}`, {
        headers: {
          'User-Agent': `Spuntino/${APP_VERSION} (+${config.origin})`,
          'Accept-Language': lang,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(GEOCODE_TIMEOUT_MS),
      });
      if (!res.ok) throw new Error('geocoder status');
      results = mapNominatim(JSON.parse(await res.text()));
    } catch {
      throw new ApiException(503, 'geocoder_unavailable');
    }
    cache.set(key, { at: t, results });
    if (cache.size > GEOCODE_CACHE_MAX) cache.delete(cache.keys().next().value!);
    return results;
  };

  r.get('/geocode', requireAuth, async (c) => {
    const { q } = parseQuery(c, geocodeQuery);
    const results = await lookup(
      c.get('auth')!.user.id,
      `q|${normalizeForSearch(q)}`,
      `/search?format=jsonv2&addressdetails=1&extratags=1&limit=5&q=${encodeURIComponent(q)}`,
    );
    return c.json<GeocodeResponse>({ results });
  });

  r.get('/geocode/reverse', requireAuth, async (c) => {
    const query = parseQuery(c, reverseGeocodeQuery);
    // ~1 m precision: enough for a venue, and nearby taps share the cache.
    const lat = (Math.round(query.lat * 1e5) / 1e5).toFixed(5);
    const lng = (Math.round(query.lng * 1e5) / 1e5).toFixed(5);
    const results = await lookup(
      c.get('auth')!.user.id,
      `r|${lat},${lng}`,
      `/reverse?format=jsonv2&addressdetails=1&extratags=1&zoom=18&lat=${lat}&lon=${lng}`,
    );
    return c.json<ReverseGeocodeResponse>({ result: results[0] ?? null });
  });

  return r;
}
