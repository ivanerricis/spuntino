import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { GeocodeResponse, MapConfig, ReverseGeocodeResponse } from '@shared/profile';
import type { FetchLike } from '../../src/server/auth/hibp';
import { appSettings } from '../../src/server/db/schema';
import { tileOrigin } from '../../src/server/maps/csp';
import { mapNominatim, mapPhoton, SUGGEST_USER_LIMIT } from '../../src/server/maps/routes';
import { APP_VERSION } from '../../src/server/version';
import { makeTestApp } from './helpers/auth';
import { loginUser, setupApi, type ApiFixture } from './helpers/api';
import { testDatabaseUrl } from './helpers/db';

const NOMINATIM = [
  {
    name: 'Caffè Pedrocchi',
    category: 'amenity',
    type: 'cafe',
    extratags: {
      cuisine: 'coffee_shop;italian',
      phone: '+390495550123;+39 049 1',
      'contact:website': 'https://pedrocchi.example',
    },
    display_name: 'Via Roma 12, Padova, Veneto, Italia',
    lat: '45.4064',
    lon: '11.8768',
    address: { road: 'Via Roma', house_number: '12', city: 'Padova' },
  },
  { display_name: 'Piazza, Borgo', lat: '44.1', lon: '10.2', address: { road: 'Piazza Grande', village: 'Borgo' } },
  { display_name: 'Only town', lat: '1', lon: '2', address: { town: 'Cittadina', house_number: '3' } },
  { display_name: 'Municipality', lat: '3', lon: '4', address: { municipality: 'Comune' } },
  { display_name: 'Broken coords', lat: 'x', lon: '4' },
  { lat: '1', lon: '2' },
];

const PHOTON = {
  type: 'FeatureCollection',
  features: [
    {
      geometry: { type: 'Point', coordinates: [14.2552, 40.8509] },
      properties: {
        name: 'Pizzeria Sorbillo',
        osm_key: 'amenity',
        osm_value: 'restaurant',
        street: 'Via dei Tribunali',
        housenumber: '32',
        postcode: '80138',
        city: 'Napoli',
        state: 'Campania',
        country: 'Italia',
        extra: { cuisine: 'pizza;italian' },
        osm_type: 'N',
        osm_id: 1234567,
      },
    },
    {
      geometry: { coordinates: [9.19, 45.4642] },
      // a malformed OSM reference is dropped, the rest of the result stays
      properties: { name: 'Milano', city: 'Milano', country: 'Italia', osm_type: 'X', osm_id: '0' },
    },
    { geometry: { coordinates: ['x', 1] }, properties: { name: 'Broken' } },
    { geometry: { coordinates: [0, 95] }, properties: { name: 'Off the globe' } },
    { geometry: { coordinates: [1, 2] }, properties: {} },
    { properties: { name: 'No geometry' } },
  ],
};

describe('mapPhoton', () => {
  it('maps the GeoJSON features to the Nominatim shape and skips broken ones', () => {
    expect(mapPhoton(PHOTON)).toEqual([
      {
        label: 'Pizzeria Sorbillo, Via dei Tribunali 32, 80138 Napoli, Campania, Italia',
        name: 'Pizzeria Sorbillo',
        kind: 'amenity:restaurant',
        cuisine: 'pizza',
        lat: 40.8509,
        lng: 14.2552,
        city: 'Napoli',
        address: 'Via dei Tribunali 32',
        osm: 'N1234567',
      },
      // name and town are the same word: written once
      {
        label: 'Milano, Italia',
        name: 'Milano',
        kind: null,
        cuisine: null,
        lat: 45.4642,
        lng: 9.19,
        city: 'Milano',
        address: null,
      },
    ]);
    expect(mapPhoton([])).toEqual([]);
    expect(mapPhoton(null)).toEqual([]);
    expect(mapPhoton({ features: 'nope' })).toEqual([]);
  });
});

describe('mapNominatim / tileOrigin', () => {
  it('maps the useful fields and skips broken items', () => {
    const r = mapNominatim(NOMINATIM);
    expect(r).toEqual([
      {
        label: 'Via Roma 12, Padova, Veneto, Italia',
        name: 'Caffè Pedrocchi',
        kind: 'amenity:cafe',
        cuisine: 'coffee_shop',
        lat: 45.4064,
        lng: 11.8768,
        city: 'Padova',
        address: 'Via Roma 12',
        phone: '+39 0495550123',
        website: 'https://pedrocchi.example',
      },
      {
        label: 'Piazza, Borgo',
        name: null,
        kind: null,
        cuisine: null,
        lat: 44.1,
        lng: 10.2,
        city: 'Borgo',
        address: 'Piazza Grande',
      },
      { label: 'Only town', name: null, kind: null, cuisine: null, lat: 1, lng: 2, city: 'Cittadina', address: null },
      { label: 'Municipality', name: null, kind: null, cuisine: null, lat: 3, lng: 4, city: 'Comune', address: null },
    ]);
    expect(mapNominatim({ not: 'a result' })).toEqual([]);
    // /reverse answers a single object
    expect(mapNominatim(NOMINATIM[0])).toEqual([r[0]]);
    expect(mapNominatim([{ display_name: 'x', lat: '95', lon: '0' }])).toEqual([]);
  });
  it('builds a safe CSP origin from a tile template', () => {
    expect(tileOrigin('https://tile.openstreetmap.org/{z}/{x}/{y}.png')).toBe('https://tile.openstreetmap.org');
    expect(tileOrigin('https://{s}.tile.example.org/{z}/{x}/{y}.png')).toBe('https://*.tile.example.org');
    expect(tileOrigin('http://localhost:8080/{z}/{x}/{y}.png')).toBe('http://localhost:8080');
    for (const bad of [
      'javascript:alert(1)',
      'https://a b/{z}',
      'https://x;script-src *',
      'ftp://x/{z}',
      '',
      'https://',
    ]) {
      expect(tileOrigin(bad), bad).toBeNull();
    }
  });
});

describe.skipIf(!testDatabaseUrl)('maps', { timeout: 30_000 }, () => {
  interface Call {
    url: string;
    headers: Record<string, string>;
  }
  const calls: Call[] = [];
  let behaviour: 'ok' | 'throw' | 'status' | 'garbage' | 'timeout' = 'ok';
  const fakeFetch: FetchLike = async (url, init) => {
    calls.push({ url, headers: init?.headers ?? {} });
    if (behaviour === 'throw') throw new Error('network down');
    if (behaviour === 'timeout') throw new DOMException('timeout', 'TimeoutError');
    if (behaviour === 'status') return { ok: false, text: async () => '[]' };
    if (behaviour === 'garbage') return { ok: true, text: async () => '<html>nope' };
    if (url.includes('/reverse?')) return { ok: true, text: async () => JSON.stringify(NOMINATIM[0]) };
    if (url.includes('/api/?')) return { ok: true, text: async () => JSON.stringify(PHOTON) };
    return { ok: true, text: async () => JSON.stringify(NOMINATIM) };
  };

  let fx: ApiFixture;
  beforeAll(async () => {
    fx = await setupApi({ geocodeFetch: fakeFetch });
  }, 60_000);
  afterAll(async () => fx?.close());

  const reset = () => {
    calls.length = 0;
    behaviour = 'ok';
    fx.t.clock.advance(5000); // clears the app-wide 1 req/s window
  };
  const setSettings = (v: Partial<typeof appSettings.$inferInsert>) =>
    fx.t.db.update(appSettings).set(v).where(eq(appSettings.id, 1));

  it('GET /api/map/config comes from app_settings', async () => {
    expect((await fx.t.agent().get('/api/map/config')).status).toBe(401);
    const { agent } = await loginUser(fx.t);
    const res = await agent.get<MapConfig>('/api/map/config');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      tileUrl: expect.stringContaining('{z}/{x}/{y}'),
      attribution: expect.any(String),
      geocodingEnabled: true,
    });
  });

  it('proxies to the geocoder with a real User-Agent and the users language, mapping the result', async () => {
    reset();
    const { agent } = await loginUser(fx.t);
    expect((await agent.put('/api/auth/locale', { locale: 'en' })).status).toBe(204);
    const res = await agent.get<GeocodeResponse>('/api/geocode?q=Via%20Roma%2012%20Padova');
    expect(res.status).toBe(200);
    expect(res.body.results).toHaveLength(4);
    expect(res.body.results[0]).toEqual({
      label: 'Via Roma 12, Padova, Veneto, Italia',
      name: 'Caffè Pedrocchi',
      kind: 'amenity:cafe',
      cuisine: 'coffee_shop',
      lat: 45.4064,
      lng: 11.8768,
      city: 'Padova',
      address: 'Via Roma 12',
      phone: '+39 0495550123',
      website: 'https://pedrocchi.example',
    });
    expect(calls).toHaveLength(1);
    const url = new URL(calls[0]!.url);
    expect(url.origin + url.pathname).toBe('https://nominatim.openstreetmap.org/search');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      format: 'jsonv2',
      addressdetails: '1',
      extratags: '1',
      limit: '15',
      viewbox: '6.6,47.1,18.6,35.4',
      q: 'Via Roma 12 Padova',
    });
    expect(calls[0]!.headers['User-Agent']).toBe(`Spuntino/${APP_VERSION} (+https://spuntino.test)`);
    expect(calls[0]!.headers['User-Agent']).not.toMatch(/@/);
    expect(calls[0]!.headers['Accept-Language']).toBe('en');
    // default language: Italian
    reset();
    const other = await loginUser(fx.t);
    await other.agent.get('/api/geocode?q=Duomo%20Milano');
    expect(calls[0]!.headers['Accept-Language']).toBe('it');
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('caches by normalised query and language, without touching the geocoder or its rate limit', async () => {
    reset();
    const { agent } = await loginUser(fx.t);
    const first = await agent.get<GeocodeResponse>('/api/geocode?q=Caff%C3%A8%20Pedrocchi');
    expect(first.status).toBe(200);
    const again = await agent.get<GeocodeResponse>('/api/geocode?q=%20caffe%20%20PEDROCCHI');
    expect(again.status).toBe(200);
    expect(again.body).toEqual(first.body);
    expect(calls).toHaveLength(1);
    // another user with the same language shares the cache; other language does not
    const sameLang = await loginUser(fx.t);
    expect((await sameLang.agent.get('/api/geocode?q=caffe%20pedrocchi')).status).toBe(200);
    expect(calls).toHaveLength(1);
    const en = await loginUser(fx.t);
    await en.agent.put('/api/auth/locale', { locale: 'en' });
    fx.t.clock.advance(1100);
    expect((await en.agent.get('/api/geocode?q=caffe%20pedrocchi')).status).toBe(200);
    expect(calls).toHaveLength(2);
    // entries expire after 24 hours
    fx.t.clock.advance(24 * 3600_000 + 1000);
    expect((await agent.get('/api/geocode?q=caffe%20pedrocchi')).status).toBe(200);
    expect(calls).toHaveLength(3);
  });

  it('allows one upstream request per second app-wide: a short queue, then 429 with retryAfter', async () => {
    reset();
    const a = await loginUser(fx.t);
    const b = await loginUser(fx.t);
    expect((await a.agent.get('/api/geocode?q=primo%20luogo')).status).toBe(200);
    // The next two wait for their turn, one second apart; there is no room for a third.
    const started = Date.now();
    const at: number[] = [];
    const queued = ['secondo', 'terzo'].map(async (q) => {
      const { status } = await b.agent.get(`/api/geocode?q=${q}%20luogo`);
      at.push(Date.now() - started);
      return status;
    });
    await expect.poll(() => calls.length, { timeout: 3000 }).toBe(2);
    const limited = await a.agent.get('/api/geocode?q=quarto%20luogo');
    expect([limited.status, limited.body.error?.code, limited.body.error?.retryAfter]).toEqual([
      429,
      'rate_limited',
      3,
    ]);
    expect(limited.headers.get('retry-after')).toBe('3');
    expect(await Promise.all(queued)).toEqual([200, 200]);
    expect(at[0]).toBeGreaterThanOrEqual(950);
    expect(at[1]).toBeGreaterThanOrEqual(1950);
    expect(calls).toHaveLength(3);
    fx.t.clock.advance(3000);
    expect((await a.agent.get('/api/geocode?q=quarto%20luogo')).status).toBe(200);
  });

  it('two people asking the same thing at once cost one upstream call', async () => {
    reset();
    const a = await loginUser(fx.t);
    const b = await loginUser(fx.t);
    const both = await Promise.all([a, b].map((x) => x.agent.get<GeocodeResponse>('/api/geocode?q=stesso%20luogo')));
    expect(both.map((r) => r.status)).toEqual([200, 200]);
    expect(both[1]!.body).toEqual(both[0]!.body);
    expect(calls).toHaveLength(1);
  });

  it('limits each user to 20 requests a minute', async () => {
    reset();
    const { agent } = await loginUser(fx.t);
    const other = await loginUser(fx.t);
    for (let i = 0; i < 20; i++) {
      fx.t.clock.advance(1100);
      expect((await agent.get(`/api/geocode?q=posto%20numero%20${i}`)).status, String(i)).toBe(200);
    }
    fx.t.clock.advance(1100);
    const res = await agent.get('/api/geocode?q=posto%20numero%2099');
    expect([res.status, res.body.error?.code]).toEqual([429, 'rate_limited']);
    expect(res.body.error?.retryAfter).toBeGreaterThanOrEqual(1);
    expect(res.headers.get('retry-after')).toBe(String(res.body.error?.retryAfter));
    // somebody else is not affected; the same user recovers after the window
    expect((await other.agent.get('/api/geocode?q=altro%20posto')).status).toBe(200);
    fx.t.clock.advance(61_000);
    expect((await agent.get('/api/geocode?q=posto%20numero%2099')).status).toBe(200);
  });

  it('answers 503 on upstream errors, timeouts, bad status and garbage, and caches nothing', async () => {
    for (const mode of ['throw', 'timeout', 'status', 'garbage'] as const) {
      reset();
      const { agent } = await loginUser(fx.t);
      behaviour = mode;
      const res = await agent.get('/api/geocode?q=errore%20simulato');
      expect([res.status, res.body.error?.code], mode).toEqual([503, 'geocoder_unavailable']);
      expect(JSON.stringify(res.body)).not.toContain('network down');
    }
    reset();
    const { agent } = await loginUser(fx.t);
    expect((await agent.get('/api/geocode?q=errore%20simulato')).status).toBe(200); // not cached as a failure
  });

  it('validates the query and requires a session', async () => {
    reset();
    expect((await fx.t.agent().get('/api/geocode?q=padova')).status).toBe(401);
    const { agent } = await loginUser(fx.t);
    for (const qs of ['', '?q=ab', `?q=${'x'.repeat(201)}`, '?q=abc&extra=1']) {
      const res = await agent.get(`/api/geocode${qs}`);
      expect([res.status, res.body.error?.code], qs).toEqual([400, 'validation']);
    }
    expect(calls).toHaveLength(0);
  });

  it('answers 404 when geocoding is disabled, and sends no request', async () => {
    reset();
    const { agent } = await loginUser(fx.t);
    await setSettings({ geocodingEnabled: false });
    try {
      const res = await agent.get('/api/geocode?q=padova%20centro');
      expect([res.status, res.body.error?.code]).toEqual([404, 'not_found']);
      expect((await agent.get<MapConfig>('/api/map/config')).body.geocodingEnabled).toBe(false);
      expect(calls).toHaveLength(0);
    } finally {
      await setSettings({ geocodingEnabled: true });
    }
  });

  it('uses the configured geocoder URL', async () => {
    reset();
    const { agent } = await loginUser(fx.t);
    await setSettings({ geocoderUrl: 'https://geo.example.org/base/' });
    try {
      await agent.get('/api/geocode?q=indirizzo%20strano');
      expect(calls[0]!.url.startsWith('https://geo.example.org/base/search?format=jsonv2')).toBe(true);
    } finally {
      await setSettings({ geocoderUrl: 'https://nominatim.openstreetmap.org' });
    }
  });

  describe('GET /api/geocode/suggest (Photon, while typing)', () => {
    it('proxies to Photon with the limit and the language, mapping the result', async () => {
      reset();
      expect((await fx.t.agent().get('/api/geocode/suggest?q=sorbillo')).status).toBe(401);
      const { agent } = await loginUser(fx.t);
      expect((await agent.get<MapConfig>('/api/map/config')).body.suggestEnabled).toBe(true);
      const res = await agent.get<GeocodeResponse>('/api/geocode/suggest?q=Sorbillo%20Napoli');
      expect(res.status).toBe(200);
      expect(res.body.results.map((r) => r.name)).toEqual(['Pizzeria Sorbillo', 'Milano']);
      expect(calls).toHaveLength(1);
      const url = new URL(calls[0]!.url);
      expect(url.origin + url.pathname).toBe('https://photon.komoot.io/api/');
      // Italian: no lang, so Photon gives the local names
      expect(Object.fromEntries(url.searchParams)).toEqual({
        limit: '15',
        lat: '42.5',
        lon: '12.5',
        zoom: '5',
        q: 'Sorbillo Napoli',
      });
      expect(calls[0]!.headers['User-Agent']).toBe(`Spuntino/${APP_VERSION} (+https://spuntino.test)`);

      reset();
      const en = await loginUser(fx.t);
      await en.agent.put('/api/auth/locale', { locale: 'en' });
      await en.agent.get('/api/geocode/suggest?q=Sorbillo%20Napoli');
      expect(new URL(calls[0]!.url).searchParams.get('lang')).toBe('en');
    });

    it('with the position: the services only get it rounded to about 10 km, and nearby users share the cache', async () => {
      reset();
      const { agent } = await loginUser(fx.t);
      expect((await agent.get('/api/geocode/suggest?q=Da%20Mario&lat=45.46&lng=9.19')).status).toBe(200);
      const url = new URL(calls[0]!.url);
      expect(['lat', 'lon', 'zoom'].map((k) => url.searchParams.get(k))).toEqual(['45.5', '9.2', '10']);
      expect((await agent.get('/api/geocode/suggest?q=Da%20Mario&lat=45.51&lng=9.21')).status).toBe(200);
      expect(calls).toHaveLength(1);

      expect((await agent.get('/api/geocode?q=Da%20Mario&lat=45.46&lng=9.19')).status).toBe(200);
      expect(new URL(calls[1]!.url).searchParams.get('viewbox')).toBe('8.7,46.0,9.7,45.0');
      for (const bad of ['lat=45.46', 'lng=9.19', 'lat=95&lng=9', 'lat=x&lng=9']) {
        expect((await agent.get(`/api/geocode/suggest?q=Da%20Mario&${bad}`)).status, bad).toBe(400);
      }
    });

    it('has its own limits: not blocked by the 1 s Nominatim window, 60 calls a minute per user', async () => {
      reset();
      const { agent } = await loginUser(fx.t);
      expect((await agent.get('/api/geocode?q=prima%20ricerca')).status).toBe(200);
      // right after a Nominatim call: Photon is a different service
      expect((await agent.get('/api/geocode/suggest?q=pizzeria%20uno')).status).toBe(200);
      // Photon calls leave 250 ms apart: two can wait, the fourth is one too many
      const quick = await Promise.all(
        ['due', 'tre', 'quattro'].map((q) => agent.get(`/api/geocode/suggest?q=pizzeria%20${q}`)),
      );
      expect(quick.map((x) => x.status).sort()).toEqual([200, 200, 429]);
      reset();
      const other = await loginUser(fx.t);
      for (let i = 0; i < SUGGEST_USER_LIMIT; i++) {
        fx.t.clock.advance(300);
        expect((await other.agent.get(`/api/geocode/suggest?q=bar%20numero%20${i}`)).status, String(i)).toBe(200);
      }
      fx.t.clock.advance(300);
      expect((await other.agent.get('/api/geocode/suggest?q=bar%20di%20troppo')).status).toBe(429);
    });

    it('caches apart from the Nominatim search', async () => {
      reset();
      const { agent } = await loginUser(fx.t);
      await agent.get('/api/geocode/suggest?q=trattoria%20cache');
      fx.t.clock.advance(1100);
      await agent.get('/api/geocode?q=trattoria%20cache');
      expect(calls.map((c) => new URL(c.url).hostname)).toEqual(['photon.komoot.io', 'nominatim.openstreetmap.org']);
      fx.t.clock.advance(1100);
      await agent.get('/api/geocode/suggest?q=Trattoria%20Cache');
      expect(calls).toHaveLength(2);
    });

    it('answers 404 when the service is empty or geocoding is off, and 503 on errors', async () => {
      reset();
      const { agent } = await loginUser(fx.t);
      await setSettings({ suggestUrl: '' });
      try {
        expect((await agent.get('/api/geocode/suggest?q=locale%20spento')).status).toBe(404);
        expect((await agent.get<MapConfig>('/api/map/config')).body).toMatchObject({
          geocodingEnabled: true,
          suggestEnabled: false,
        });
      } finally {
        await setSettings({ suggestUrl: 'https://photon.komoot.io' });
      }
      await setSettings({ geocodingEnabled: false });
      try {
        expect((await agent.get('/api/geocode/suggest?q=locale%20spento')).status).toBe(404);
        expect((await agent.get<MapConfig>('/api/map/config')).body.suggestEnabled).toBe(false);
      } finally {
        await setSettings({ geocodingEnabled: true });
      }
      expect(calls).toHaveLength(0);
      behaviour = 'garbage';
      const res = await agent.get('/api/geocode/suggest?q=errore%20photon');
      expect([res.status, res.body.error?.code]).toEqual([503, 'geocoder_unavailable']);
      expect((await agent.get('/api/geocode/suggest?q=ab')).status).toBe(400);
    });
  });

  it('GET /api/geocode/details reads one OSM object from Nominatim (the cuisine Photon lacks)', async () => {
    reset();
    expect((await fx.t.agent().get('/api/geocode/details?osm=N1')).status).toBe(401);
    const { agent } = await loginUser(fx.t);
    for (const bad of [
      '',
      '?osm=1234',
      '?osm=X12',
      '?osm=N0',
      '?osm=N12;W3',
      `?osm=N${'9'.repeat(20)}`,
      '?osm=N1&x=1',
    ]) {
      expect((await agent.get(`/api/geocode/details${bad}`)).status, bad).toBe(400);
    }
    expect(calls).toHaveLength(0);
    const res = await agent.get<ReverseGeocodeResponse>('/api/geocode/details?osm=W4567');
    expect(res.status).toBe(200);
    expect(res.body.result).toMatchObject({ name: 'Caffè Pedrocchi', kind: 'amenity:cafe', cuisine: 'coffee_shop' });
    const url = new URL(calls[0]!.url);
    expect(url.origin + url.pathname).toBe('https://nominatim.openstreetmap.org/lookup');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      format: 'jsonv2',
      addressdetails: '1',
      extratags: '1',
      osm_ids: 'W4567',
    });
    // cached, and bound by the 1 request a second of Nominatim
    expect((await agent.get('/api/geocode/details?osm=W4567')).status).toBe(200);
    expect(calls).toHaveLength(1);
    expect((await agent.get('/api/geocode/details?osm=R89')).status).toBe(200);
    expect(calls).toHaveLength(2);
  });

  describe('CSP img-src follows the configured tile server', () => {
    const imgSrc = async (t: ReturnType<typeof makeTestApp>) => {
      const csp = (await t.app.request('/healthz')).headers.get('Content-Security-Policy') ?? '';
      return csp.split('; ').find((d) => d.startsWith('img-src'));
    };

    it('allows the OSM tile origin by default and keeps the other directives', async () => {
      const csp = (await fx.t.app.request('/healthz')).headers.get('Content-Security-Policy')!;
      expect(csp).toContain("img-src 'self' data: blob: https://tile.openstreetmap.org");
      for (const d of [
        "default-src 'self'",
        "script-src 'self'",
        "style-src 'self' 'unsafe-inline'",
        "font-src 'self'",
        "connect-src 'self'",
        "manifest-src 'self'",
        "worker-src 'self'",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        "frame-ancestors 'none'",
      ]) {
        expect(csp.split('; ')).toContain(d);
      }
      // also on API errors and the SPA fallback
      expect((await fx.t.app.request('/api/nope')).headers.get('Content-Security-Policy')).toBe(csp);
      expect((await fx.t.app.request('/some/page')).headers.get('Content-Security-Policy')).toBe(csp);
    });

    it('follows app_settings.map_tile_url (read once, cached for 60 seconds)', async () => {
      const original = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
      await setSettings({ mapTileUrl: 'https://{s}.tiles.example.org/{z}/{x}/{y}.png' });
      try {
        const fresh = makeTestApp(fx.database.db, { env: { UPLOADS_DIR: fx.uploadsDir } });
        expect(await imgSrc(fresh)).toBe("img-src 'self' data: blob: https://*.tiles.example.org");
        await setSettings({ mapTileUrl: 'https://other.example.org/{z}/{x}/{y}.png' });
        expect(await imgSrc(fresh)).toBe("img-src 'self' data: blob: https://*.tiles.example.org"); // still cached
        const later = makeTestApp(fx.database.db, { env: { UPLOADS_DIR: fx.uploadsDir } });
        expect(await imgSrc(later)).toBe("img-src 'self' data: blob: https://other.example.org");
      } finally {
        await setSettings({ mapTileUrl: original });
      }
    });

    it('falls back to OSM when the stored URL is not usable', async () => {
      await setSettings({ mapTileUrl: 'javascript:alert(1)' });
      try {
        const fresh = makeTestApp(fx.database.db, { env: { UPLOADS_DIR: fx.uploadsDir } });
        expect(await imgSrc(fresh)).toBe("img-src 'self' data: blob: https://tile.openstreetmap.org");
      } finally {
        await setSettings({ mapTileUrl: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png' });
      }
    });
  });

  it('GET /api/geocode/reverse returns the address at a point, rounded and cached', async () => {
    reset();
    const { agent } = await loginUser(fx.t);
    expect((await fx.t.agent().get('/api/geocode/reverse?lat=45.4&lng=11.8')).status).toBe(401);
    expect((await agent.get('/api/geocode/reverse?lat=95&lng=11.8')).status).toBe(400);
    expect((await agent.get('/api/geocode/reverse?lat=abc&lng=11.8')).status).toBe(400);

    const res = await agent.get<ReverseGeocodeResponse>('/api/geocode/reverse?lat=45.406412345&lng=11.876799999');
    expect(res.status).toBe(200);
    expect(res.body.result).toMatchObject({ name: 'Caffè Pedrocchi', city: 'Padova', address: 'Via Roma 12' });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toContain(
      '/reverse?format=jsonv2&addressdetails=1&extratags=1&zoom=18&lat=45.40641&lon=11.87680',
    );

    // Same point within ~1 m: served from the cache, no upstream call even inside the 1 s window.
    const again = await agent.get<ReverseGeocodeResponse>('/api/geocode/reverse?lat=45.406414&lng=11.876801');
    expect(again.status).toBe(200);
    expect(calls).toHaveLength(1);
  });

  it('GET /api/geocode/reverse answers null where the geocoder knows nothing', async () => {
    reset();
    const { agent } = await loginUser(fx.t);
    behaviour = 'garbage';
    expect((await agent.get('/api/geocode/reverse?lat=10&lng=10')).status).toBe(503);
    reset();
    const empty: FetchLike = async () => ({
      ok: true,
      text: async () => JSON.stringify({ error: 'Unable to geocode' }),
    });
    const fx2 = await setupApi({ geocodeFetch: empty });
    try {
      const u = await loginUser(fx2.t);
      const res = await u.agent.get<ReverseGeocodeResponse>('/api/geocode/reverse?lat=0&lng=0');
      expect(res.status).toBe(200);
      expect(res.body.result).toBeNull();
    } finally {
      await fx2.close();
    }
  });
});
