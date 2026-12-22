import { and, desc, eq, like, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import {
  geocodeQuery,
  osmDetailsQuery,
  reverseGeocodeQuery,
  type GeocodeResponse,
  type GeocodeResult,
  type MapConfig,
  type ReverseGeocodeResponse,
} from '@shared/profile';
import { ITALIAN_REGIONS } from '@shared/overture';
import { requireAuth } from '../authz/middleware';
import type { AuthDeps } from '../auth/context';
import type { FetchLike } from '../auth/hibp';
import type { Database } from '../db/client';
import { appSettings, overturePlaces, userPreferences } from '../db/schema';
import type { AppEnv } from '../http/env';
import { ApiException } from '../http/errors';
import type { OvertureService } from '../overture/service';
import { parseQuery } from '../http/validate';
import { normalizeForSearch } from '../text';
import { APP_VERSION } from '../version';

export const GEOCODE_GLOBAL_INTERVAL_MS = 1000;
export const GEOCODE_USER_LIMIT = 20;
export const GEOCODE_USER_WINDOW_MS = 60_000;
export const GEOCODE_CACHE_MAX = 500;
export const GEOCODE_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
export const GEOCODE_TIMEOUT_MS = 5000;
/** Results while typing: the client waits for a pause, so a few calls a second per instance are plenty. */
export const SUGGEST_GLOBAL_INTERVAL_MS = 250;
export const SUGGEST_USER_LIMIT = 60;
export const SUGGEST_LIMIT = 6;

export interface MapsDeps extends AuthDeps {
  /** HTTP client for the geocoder, injectable for tests. */
  geocodeFetch: FetchLike;
  /** Extra venues from Overture Maps, merged into the suggestions; none when the feature is not wired. */
  overture?: OvertureService | undefined;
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

interface PhotonFeature {
  geometry?: { coordinates?: unknown };
  properties?: Record<string, unknown> & { extra?: Record<string, unknown> | null };
}

/** Photon answers GeoJSON with the OSM tags split into fields; mapped to the same shape as Nominatim. */
export function mapPhoton(raw: unknown): GeocodeResult[] {
  const features = (raw as { features?: unknown } | null)?.features;
  if (!Array.isArray(features)) return [];
  const out: GeocodeResult[] = [];
  for (const f of features as PhotonFeature[]) {
    const coords = f?.geometry?.coordinates;
    if (!Array.isArray(coords)) continue;
    const lng = Number(coords[0]);
    const lat = Number(coords[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) continue;
    const p = f.properties ?? {};
    const name = str(p.name);
    const street = str(p.street);
    const number = str(p.housenumber);
    const address = street ? (number ? `${street} ${number}` : street) : null;
    const city = str(p.city) ?? str(p.town) ?? str(p.village) ?? str(p.municipality);
    const place = [str(p.postcode), city].filter(Boolean).join(' ') || null;
    // Same order as Nominatim's display_name: name, street, town, region, country (no repeats).
    const parts = [name, address, place, str(p.state), str(p.country)].filter((v): v is string => !!v);
    const label = [...new Set(parts)].join(', ');
    if (!label) continue;
    const osmType = str(p.osm_type);
    const osmId = typeof p.osm_id === 'number' || typeof p.osm_id === 'string' ? String(p.osm_id) : '';
    const osm = osmType && /^[NWR]$/.test(osmType) && /^[1-9]\d{0,18}$/.test(osmId) ? `${osmType}${osmId}` : null;
    out.push({
      label,
      name,
      kind: str(p.osm_key) && str(p.osm_value) ? `${str(p.osm_key)}:${str(p.osm_value)}` : null,
      cuisine: str(p.extra?.cuisine)?.split(';')[0]?.trim() ?? null,
      lat,
      lng,
      city,
      address,
      ...(osm ? { osm } : {}),
    });
  }
  return out;
}

export const OVERTURE_LIMIT = 6;
export const MERGED_LIMIT = 8;
/** An Overture venue this close to an OpenStreetMap one with a matching name is the same place. */
export const DUPLICATE_DISTANCE_M = 150;

/** Great-circle distance in metres. */
export function haversineMeters(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

const resultName = (r: GeocodeResult) => normalizeForSearch(r.name ?? r.label.split(',')[0] ?? '');

function sameVenue(a: GeocodeResult, b: GeocodeResult): boolean {
  if (haversineMeters(a, b) > DUPLICATE_DISTANCE_M) return false;
  const x = resultName(a);
  const y = resultName(b);
  return x !== '' && y !== '' && (x === y || x.includes(y) || y.includes(x));
}

/** OpenStreetMap results first, then the Overture ones that are not the same venue, up to `limit` in all. */
export function mergeResults(osm: GeocodeResult[], overture: GeocodeResult[], limit = MERGED_LIMIT): GeocodeResult[] {
  const out = osm.slice(0, limit);
  for (const o of overture) {
    if (out.length >= limit) break;
    if (!osm.some((x) => sameVenue(o, x))) out.push(o);
  }
  return out;
}

/** Overture venues whose name and town contain every word of the query, the closest match first. */
export async function searchOverture(db: Database, q: string): Promise<GeocodeResult[]> {
  const normalized = normalizeForSearch(q);
  const tokens = [...new Set(normalized.split(' ').filter((t) => t.length >= 2))].slice(0, 8);
  if (tokens.length === 0) return [];
  const rows = await db
    .select()
    .from(overturePlaces)
    .where(and(...tokens.map((t) => like(overturePlaces.searchText, `%${t.replace(/[\\%_]/g, '\\$&')}%`))))
    .orderBy(desc(sql`word_similarity(${normalized}, ${overturePlaces.searchText})`), overturePlaces.name)
    .limit(OVERTURE_LIMIT);
  return rows.map((p) => {
    const place = [p.postcode, p.city].filter(Boolean).join(' ') || null;
    const region = ITALIAN_REGIONS.find((x) => x.code === p.region)?.name ?? null;
    const parts = [p.name, p.address, place, region, 'Italia'].filter((v): v is string => !!v);
    return {
      label: [...new Set(parts)].join(', '),
      name: p.name,
      kind: p.kind,
      cuisine: p.cuisine,
      lat: p.lat,
      lng: p.lng,
      city: p.city,
      address: p.address,
      source: 'overture' as const,
    };
  });
}

interface Upstream {
  /** Base URL from app_settings. */
  base: string;
  /** Path and query, given the user's language. */
  path: (lang: 'it' | 'en') => string;
  map: (raw: unknown) => GeocodeResult[];
  /** One upstream call at most every this many milliseconds, for the whole instance. */
  globalIntervalMs: number;
  /** Calls per user per minute (cache hits included). */
  userLimit: number;
}

export function createMapRoutes(deps: MapsDeps) {
  const { db, now, config, geocodeFetch, overture } = deps;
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
      suggestEnabled: s ? s.geocodingEnabled && s.suggestUrl !== '' : true,
    });
  });

  const cache = new Map<string, { at: number; results: GeocodeResult[] }>();
  /** Per-user hits and the last upstream call, kept apart for each service. */
  const userHits = new Map<string, number[]>();
  const lastUpstreamAt = new Map<string, number>();

  /**
   * Shared path of every lookup: per-user limit, cache (LRU, 24 h), a minimum interval between upstream
   * calls for the whole instance, 5 s timeout. Nominatim's usage policy asks for exactly this (1 a second).
   */
  const lookup = async (userId: string, cacheKey: string, upstream: Upstream): Promise<GeocodeResult[]> => {
    const t = now().getTime();
    const service = upstream.base;
    const hitsKey = `${service}|${userId}`;
    const hits = (userHits.get(hitsKey) ?? []).filter((h) => t - h < GEOCODE_USER_WINDOW_MS);
    if (hits.length >= upstream.userLimit) {
      const retryAfter = Math.max(1, Math.ceil((hits[0]! + GEOCODE_USER_WINDOW_MS - t) / 1000));
      userHits.set(hitsKey, hits);
      throw new ApiException(429, 'rate_limited', { retryAfter });
    }
    hits.push(t);
    userHits.set(hitsKey, hits);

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

    if (t - (lastUpstreamAt.get(service) ?? Number.NEGATIVE_INFINITY) < upstream.globalIntervalMs) {
      throw new ApiException(429, 'rate_limited', { retryAfter: 1 });
    }
    lastUpstreamAt.set(service, t);

    let results: GeocodeResult[];
    try {
      const res = await geocodeFetch(`${upstream.base.replace(/\/+$/, '')}${upstream.path(lang)}`, {
        headers: {
          'User-Agent': `Spuntino/${APP_VERSION} (+${config.origin})`,
          'Accept-Language': lang,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(GEOCODE_TIMEOUT_MS),
      });
      if (!res.ok) throw new Error('geocoder status');
      results = upstream.map(JSON.parse(await res.text()));
    } catch {
      throw new ApiException(503, 'geocoder_unavailable');
    }
    cache.set(key, { at: t, results });
    if (cache.size > GEOCODE_CACHE_MAX) cache.delete(cache.keys().next().value!);
    return results;
  };

  /**
   * Venues of the Overture extract for a query, run next to the upstream call. Never throws and never counts
   * against the upstream limits; skipped when nothing has been imported.
   */
  const overtureFor = async (q: string): Promise<GeocodeResult[]> => {
    try {
      return overture && (await overture.hasData()) ? await searchOverture(db, q) : [];
    } catch {
      return [];
    }
  };
  /**
   * The upstream results (cached on their own) merged with the Overture ones, which are never cached with
   * them. If the geocoder is down but Overture knows something, that is the answer.
   */
  const withOverture = async (q: string, upstream: Promise<GeocodeResult[]>): Promise<GeocodeResult[]> => {
    const extra = overtureFor(q);
    let osm: GeocodeResult[];
    try {
      osm = await upstream;
    } catch (err) {
      if (err instanceof ApiException && err.code === 'geocoder_unavailable') {
        const found = await extra;
        if (found.length) return found;
      }
      throw err;
    }
    return mergeResults(osm, await extra);
  };

  /** Nominatim: searching with the button, and the point tapped on the map. */
  const nominatim = async (path: string): Promise<Upstream> => {
    const s = await settings();
    if (!s?.geocodingEnabled) throw new ApiException(404, 'not_found');
    return {
      base: s.geocoderUrl,
      path: () => path,
      map: mapNominatim,
      globalIntervalMs: GEOCODE_GLOBAL_INTERVAL_MS,
      userLimit: GEOCODE_USER_LIMIT,
    };
  };

  r.get('/geocode', requireAuth, async (c) => {
    const { q } = parseQuery(c, geocodeQuery);
    const upstream = await nominatim(
      `/search?format=jsonv2&addressdetails=1&extratags=1&limit=5&q=${encodeURIComponent(q)}`,
    );
    const results = await withOverture(q, lookup(c.get('auth')!.user.id, `q|${normalizeForSearch(q)}`, upstream));
    return c.json<GeocodeResponse>({ results });
  });

  /** Photon: results while typing, which Nominatim's policy forbids. */
  r.get('/geocode/suggest', requireAuth, async (c) => {
    const { q } = parseQuery(c, geocodeQuery);
    const s = await settings();
    if (!s?.geocodingEnabled || !s.suggestUrl) throw new ApiException(404, 'not_found');
    const results = await withOverture(
      q,
      lookup(c.get('auth')!.user.id, `s|${normalizeForSearch(q)}`, {
        base: s.suggestUrl,
        // Without lang Photon gives the local names, Italian in Italy; English is asked for explicitly.
        path: (lang) => `/api/?limit=${SUGGEST_LIMIT}&q=${encodeURIComponent(q)}${lang === 'en' ? '&lang=en' : ''}`,
        map: mapPhoton,
        globalIntervalMs: SUGGEST_GLOBAL_INTERVAL_MS,
        userLimit: SUGGEST_USER_LIMIT,
      }),
    );
    return c.json<GeocodeResponse>({ results });
  });

  /**
   * Nominatim's tags of one object chosen among the Photon suggestions (the public Photon has no cuisine):
   * one request when the user picks, which the Nominatim policy allows.
   */
  r.get('/geocode/details', requireAuth, async (c) => {
    const { osm } = parseQuery(c, osmDetailsQuery);
    const results = await lookup(
      c.get('auth')!.user.id,
      `d|${osm}`,
      await nominatim(`/lookup?format=jsonv2&addressdetails=1&extratags=1&osm_ids=${osm}`),
    );
    return c.json<ReverseGeocodeResponse>({ result: results[0] ?? null });
  });

  r.get('/geocode/reverse', requireAuth, async (c) => {
    const query = parseQuery(c, reverseGeocodeQuery);
    // ~1 m precision: enough for a venue, and nearby taps share the cache.
    const lat = (Math.round(query.lat * 1e5) / 1e5).toFixed(5);
    const lng = (Math.round(query.lng * 1e5) / 1e5).toFixed(5);
    const results = await lookup(
      c.get('auth')!.user.id,
      `r|${lat},${lng}`,
      await nominatim(`/reverse?format=jsonv2&addressdetails=1&extratags=1&zoom=18&lat=${lat}&lon=${lng}`),
    );
    return c.json<ReverseGeocodeResponse>({ result: results[0] ?? null });
  });

  return r;
}
