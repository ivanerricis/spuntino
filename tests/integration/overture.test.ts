import { createHash, randomBytes } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { eq } from 'drizzle-orm';
import postgres from 'postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  OVERTURE_MAX_FILE_BYTES,
  overtureAsset,
  overtureContactsAsset,
  type OvertureStatusDto,
  type RegionCode,
} from '@shared/overture';
import type { GeocodeResponse } from '@shared/profile';
import type { FetchLike } from '../../src/server/auth/hibp';
import { createDatabase } from '../../src/server/db/client';
import { runMigrations } from '../../src/server/db/migrate';
import { appSettings, auditLog, overturePlaces, overtureRegions } from '../../src/server/db/schema';
import { OvertureService, type OvertureFetch } from '../../src/server/overture/service';
import { makeTestApp, type TestApp } from './helpers/auth';
import { elevate, loginAdmin, loginUser } from './helpers/api';
import { testDatabaseUrl } from './helpers/db';

const REPO = 'owner/app';
const silent = { info() {}, warn() {}, error() {} };

const PHOTON = {
  features: [
    {
      geometry: { coordinates: [14.2552, 40.8509] },
      properties: { name: 'Pizzeria Sorbillo', osm_key: 'amenity', osm_value: 'restaurant', city: 'Napoli' },
    },
  ],
};

const row = (id: string, name: string, over: Record<string, unknown> = {}) => ({
  id,
  name,
  cat: 'pizza_restaurant',
  lat: 45.4,
  lng: 11.9,
  addr: 'Via Roma 1',
  city: 'Padova',
  pc: '35100',
  ...over,
});
const regionFile = (region: RegionCode, release: string, rows: unknown[]) =>
  gzipSync(
    [{ format: 1, release, region, count: rows.length }, ...rows].map((l) => JSON.stringify(l)).join('\n') + '\n',
  );

describe.skipIf(!testDatabaseUrl)('Overture Maps venues', { timeout: 60_000 }, () => {
  /** What the fake GitHub serves: path after the host -> body or status. */
  let releases: Array<{ tag_name: string; draft?: boolean }> = [];
  const assets = new Map<string, Buffer | number | 'throw'>();
  let apiStatus = 200;
  const requested: string[] = [];
  const overtureFetch: OvertureFetch = async (url) => {
    requested.push(url);
    if (url.startsWith('https://api.github.com/')) {
      return new Response(JSON.stringify(releases), { status: apiStatus });
    }
    const asset = assets.get(url);
    if (asset === 'throw') throw new Error('network down');
    if (asset === undefined) return new Response('not found', { status: 404 });
    if (typeof asset === 'number') return new Response('x', { status: asset });
    return new Response(asset);
  };
  const base = (release: string) => `https://github.com/${REPO}/releases/download/overture-${release}`;
  /** Publishes a release with its region files and a SHA256SUMS that matches (or `lie`s about one file). */
  const publish = (release: string, files: Partial<Record<RegionCode, Buffer>>, lie?: RegionCode) => {
    if (!releases.some((r) => r.tag_name === `overture-${release}`)) releases.push({ tag_name: `overture-${release}` });
    const lines: string[] = [];
    for (const [code, buf] of Object.entries(files) as Array<[RegionCode, Buffer]>) {
      assets.set(`${base(release)}/${overtureAsset(code)}`, buf);
      const digest = code === lie ? '0'.repeat(64) : createHash('sha256').update(buf).digest('hex');
      lines.push(`${digest}  ${overtureAsset(code)}`);
    }
    assets.set(`${base(release)}/SHA256SUMS`, Buffer.from(lines.join('\n') + '\n'));
  };

  /** Adds the phones and websites of a region to a release already published. */
  const publishContacts = (release: string, code: RegionCode, rows: unknown[], lie = false) => {
    const buf = regionFile(code, release, rows);
    const digest = lie ? '0'.repeat(64) : createHash('sha256').update(buf).digest('hex');
    const sums = `${base(release)}/SHA256SUMS`;
    const others = (assets.get(sums) as Buffer).toString().replace(/^.*contacts.*\n/gm, '');
    assets.set(`${base(release)}/${overtureContactsAsset(code)}`, buf);
    assets.set(sums, Buffer.from(`${others}${digest}  ${overtureContactsAsset(code)}\n`));
  };

  /** A database of its own: geocoding settings and the Overture tables are global, other suites change them. */
  const dbName = `spuntino_overture_${randomBytes(4).toString('hex')}_test`;
  const fx = {} as { database: ReturnType<typeof createDatabase> };
  let t: TestApp;
  let service: OvertureService;
  let photonBehaviour: 'ok' | 'down' = 'ok';
  const geocodeFetch: FetchLike = async (url) => {
    if (photonBehaviour === 'down') throw new Error('photon down');
    if (url.includes('/api/?')) return { ok: true, text: async () => JSON.stringify(PHOTON) };
    return {
      ok: true,
      text: async () =>
        JSON.stringify([{ display_name: 'Via Zzyzx, Napoli', name: 'Via Zzyzx', lat: '10', lon: '10' }]),
    };
  };

  beforeAll(async () => {
    const admin = postgres(testDatabaseUrl!, { max: 1, onnotice: () => {} });
    await admin.unsafe(`CREATE DATABASE "${dbName}"`);
    await admin.end();
    const u = new URL(testDatabaseUrl!);
    u.pathname = `/${dbName}`;
    await runMigrations(u.toString());
    fx.database = createDatabase(u.toString(), { max: 4 });
    service = new OvertureService({ db: fx.database.db, logger: silent, repo: REPO, fetch: overtureFetch });
    t = makeTestApp(fx.database.db, { geocodeFetch, overture: service });
  }, 60_000);

  const wipe = async () => {
    await fx.database.db.delete(overturePlaces);
    await fx.database.db.delete(overtureRegions);
    await fx.database.db
      .update(appSettings)
      .set({ overtureLatestRelease: null, overtureCheckedAt: null })
      .where(eq(appSettings.id, 1));
  };
  beforeEach(async () => {
    await service.settled();
    await wipe();
    releases = [];
    assets.clear();
    apiStatus = 200;
    requested.length = 0;
    photonBehaviour = 'ok';
    t.clock.advance(5000);
  });
  afterAll(async () => {
    await service?.settled();
    await fx.database?.close();
    const admin = postgres(testDatabaseUrl!, { max: 1, onnotice: () => {} });
    await admin.unsafe(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
    await admin.end();
  });

  const places = () => fx.database.db.select().from(overturePlaces);
  const regionRow = async (code: RegionCode) =>
    (await fx.database.db.select().from(overtureRegions).where(eq(overtureRegions.region, code)))[0];

  describe('import', () => {
    it('imports a picked region from the latest release, keeping only food venues', async () => {
      publish('2026-11-18.0', { 'IT-34': regionFile('IT-34', '2026-11-18.0', [row('aaaaaaaa-old1', 'Vecchio')]) });
      publish('2026-12-16.0', {
        'IT-34': regionFile('IT-34', '2026-12-16.0', [
          row('aaaaaaaa-0001', 'Pizzeria Zzyzx'),
          row('aaaaaaaa-0002', 'Caffè Già', { cat: 'cafe', addr: null, city: 'Venezia', pc: null }),
          row('aaaaaaaa-0003', 'Ferramenta', { cat: 'hardware_store' }),
        ]),
      });
      await service.setRegions(['IT-34']);
      await service.settled();

      expect(await regionRow('IT-34')).toMatchObject({
        region: 'IT-34',
        release: '2026-12-16.0',
        count: 2,
        status: 'ok',
        errorCode: null,
      });
      expect((await regionRow('IT-34'))!.importedAt).toBeInstanceOf(Date);
      expect((await places()).map((p) => [p.id, p.kind, p.cuisine, p.searchText]).sort()).toEqual([
        ['aaaaaaaa-0001', 'amenity:restaurant', 'pizza', 'pizzeria zzyzx padova'],
        ['aaaaaaaa-0002', 'amenity:cafe', null, 'caffe gia venezia'],
      ]);
      const status = await service.status();
      expect(status.latestRelease).toBe('2026-12-16.0');
      expect(status.checkedAt).not.toBeNull();
      expect(status.regions).toEqual([
        expect.objectContaining({ code: 'IT-34', status: 'ok', release: '2026-12-16.0', count: 2 }),
      ]);
      // the GitHub API call carries nothing about the installation
      expect(requested[0]).toBe(`https://api.github.com/repos/${REPO}/releases?per_page=30`);
      // a second sync with nothing newer downloads nothing
      requested.length = 0;
      await service.sync();
      expect(requested).toEqual([`https://api.github.com/repos/${REPO}/releases?per_page=30`]);
    });

    it('replaces the venues of the region on a new release, in one go', async () => {
      publish('2026-12-16.0', {
        'IT-34': regionFile('IT-34', '2026-12-16.0', [row('aaaaaaaa-0001', 'Uno'), row('aaaaaaaa-0002', 'Due')]),
        'IT-62': regionFile('IT-62', '2026-12-16.0', [row('bbbbbbbb-0001', 'Roma Uno')]),
      });
      await service.setRegions(['IT-34', 'IT-62']);
      await service.settled();
      expect((await places()).map((p) => p.id).sort()).toEqual(['aaaaaaaa-0001', 'aaaaaaaa-0002', 'bbbbbbbb-0001']);

      publish('2026-12-17.0', {
        'IT-34': regionFile('IT-34', '2026-12-17.0', [row('aaaaaaaa-0002', 'Due bis'), row('aaaaaaaa-0003', 'Tre')]),
        'IT-62': regionFile('IT-62', '2026-12-17.0', []),
      });
      await service.sync();
      expect((await places()).map((p) => [p.id, p.name]).sort()).toEqual([
        ['aaaaaaaa-0002', 'Due bis'],
        ['aaaaaaaa-0003', 'Tre'],
      ]);
      expect(await regionRow('IT-34')).toMatchObject({ release: '2026-12-17.0', count: 2, status: 'ok' });
      expect(await regionRow('IT-62')).toMatchObject({ release: '2026-12-17.0', count: 0, status: 'ok' });
    });

    it('keeps the old venues when a new import fails, and tries again on the next sync', async () => {
      publish('2026-12-16.0', { 'IT-34': regionFile('IT-34', '2026-12-16.0', [row('aaaaaaaa-0001', 'Uno')]) });
      await service.setRegions(['IT-34']);
      await service.settled();

      // checksum that does not match
      publish(
        '2026-12-17.0',
        { 'IT-34': regionFile('IT-34', '2026-12-17.0', [row('aaaaaaaa-0009', 'Nuovo')]) },
        'IT-34',
      );
      await service.sync();
      expect(await regionRow('IT-34')).toMatchObject({
        release: '2026-12-16.0',
        count: 1,
        status: 'failed',
        errorCode: 'checksum',
      });
      expect((await places()).map((p) => p.id)).toEqual(['aaaaaaaa-0001']);
      expect((await service.status()).latestRelease).toBe('2026-12-17.0');

      // a bad row in the middle of the file: nothing of it is stored
      publish('2026-12-17.0', {
        'IT-34': regionFile('IT-34', '2026-12-17.0', [row('aaaaaaaa-0009', 'Nuovo'), { id: 'x' }]),
      });
      await service.sync();
      expect(await regionRow('IT-34')).toMatchObject({
        release: '2026-12-16.0',
        status: 'failed',
        errorCode: 'format',
      });
      expect((await places()).map((p) => p.id)).toEqual(['aaaaaaaa-0001']);

      // fixed upstream: the failed region is retried and recovers
      publish('2026-12-17.0', { 'IT-34': regionFile('IT-34', '2026-12-17.0', [row('aaaaaaaa-0009', 'Nuovo')]) });
      await service.sync();
      expect(await regionRow('IT-34')).toMatchObject({
        release: '2026-12-17.0',
        status: 'ok',
        errorCode: null,
      });
      expect((await places()).map((p) => p.id)).toEqual(['aaaaaaaa-0009']);
    });

    it('reports network, not found and too large errors', async () => {
      publish('2026-12-16.0', { 'IT-34': regionFile('IT-34', '2026-12-16.0', [row('aaaaaaaa-0001', 'Uno')]) });
      const url = `${base('2026-12-16.0')}/${overtureAsset('IT-34')}`;
      await service.setRegions(['IT-34']);
      await service.settled();
      const failWith = async (value: Buffer | number | 'throw' | undefined, code: string) => {
        const original = assets.get(url)!;
        if (value === undefined) assets.delete(url);
        else assets.set(url, value);
        await service.importRegion('IT-34', '2026-12-16.0');
        assets.set(url, original);
        expect(await regionRow('IT-34'), code).toMatchObject({
          status: 'failed',
          errorCode: code,
          release: '2026-12-16.0',
        });
      };
      await failWith('throw', 'network');
      await failWith(503, 'network');
      await failWith(undefined, 'not_found');
      await failWith(Buffer.alloc(OVERTURE_MAX_FILE_BYTES + 1), 'too_large');
      expect((await places()).map((p) => p.id)).toEqual(['aaaaaaaa-0001']);
      await service.importRegion('IT-34', '2026-12-16.0');
      expect(await regionRow('IT-34')).toMatchObject({ status: 'ok', errorCode: null });
    });

    it('adds phones and websites from their own file, trying again when it cannot be used', async () => {
      const release = '2026-12-16.0';
      publish(release, {
        'IT-34': regionFile('IT-34', release, [row('aaaaaaaa-0001', 'Uno'), row('aaaaaaaa-0002', 'Due')]),
      });
      const contacts = [
        { id: 'aaaaaaaa-0001', phone: '+39 049 555', website: 'https://uno.example' },
        { id: 'aaaaaaaa-0009', phone: '049 1', website: null },
      ];
      publishContacts(release, 'IT-34', contacts, true);
      await service.setRegions(['IT-34']);
      await service.settled();
      // The venues are there anyway.
      expect(await regionRow('IT-34')).toMatchObject({ status: 'ok', count: 2, contactsChecked: false });
      publishContacts(release, 'IT-34', contacts);
      await service.sync();
      expect(await regionRow('IT-34')).toMatchObject({ status: 'ok', count: 2, contactsChecked: true });
      expect((await places()).map((p) => [p.name, p.phone, p.website]).sort()).toEqual([
        ['Due', null, null],
        ['Uno', '+39 049 555', 'https://uno.example'],
      ]);
      const { agent } = await loginUser(t);
      const { results } = (await agent.get<GeocodeResponse>('/api/geocode/suggest?q=Uno')).body;
      expect(results.at(-1)).toMatchObject({ name: 'Uno', phone: '+39 049 555', website: 'https://uno.example' });

      // Imported by a version that did not know them: once more, though the release is the same.
      await fx.database.db.update(overtureRegions).set({ contactsChecked: false });
      requested.length = 0;
      await service.sync();
      expect(requested.some((u) => u.endsWith(overtureContactsAsset('IT-34')))).toBe(true);
      expect((await regionRow('IT-34'))!.contactsChecked).toBe(true);
    });

    it('keeps the last known latest release when GitHub cannot be reached', async () => {
      publish('2026-12-16.0', { 'IT-34': regionFile('IT-34', '2026-12-16.0', []) });
      expect(await service.checkLatest()).toBe('2026-12-16.0');
      apiStatus = 500;
      expect(await service.checkLatest()).toBe('2026-12-16.0');
      expect((await service.status()).latestRelease).toBe('2026-12-16.0');
    });

    it('removing a region deletes its venues and leaves the others', async () => {
      publish('2026-12-16.0', {
        'IT-34': regionFile('IT-34', '2026-12-16.0', [row('aaaaaaaa-0001', 'Uno')]),
        'IT-62': regionFile('IT-62', '2026-12-16.0', [row('bbbbbbbb-0001', 'Roma Uno')]),
      });
      await service.setRegions(['IT-34', 'IT-62']);
      await service.settled();
      await service.setRegions(['IT-62']);
      await service.settled();
      expect((await places()).map((p) => p.id)).toEqual(['bbbbbbbb-0001']);
      expect((await service.status()).regions.map((r) => r.code)).toEqual(['IT-62']);
      await service.setRegions([]);
      await service.settled();
      expect(await places()).toEqual([]);
      expect((await service.status()).regions).toEqual([]);
    });

    it('does not write anything when the region is dropped while its file is downloading', async () => {
      publish('2026-12-16.0', { 'IT-34': regionFile('IT-34', '2026-12-16.0', [row('aaaaaaaa-0001', 'Uno')]) });
      await service.setRegions(['IT-34']);
      await service.settled();
      await service.setRegions([]);
      await service.settled();
      expect(await service.importRegion('IT-34', '2026-12-16.0')).toBe(false);
      expect(await places()).toEqual([]);
    });

    it('does nothing without regions or a repository', async () => {
      publish('2026-12-16.0', { 'IT-34': regionFile('IT-34', '2026-12-16.0', []) });
      await service.sync();
      expect(requested).toEqual([]);
      const off = new OvertureService({ db: fx.database.db, logger: silent, repo: null, fetch: overtureFetch });
      expect(await off.checkLatest()).toBeNull();
      await off.setRegions(['IT-34']);
      await off.settled();
      expect(requested).toEqual([]);
      expect(await regionRow('IT-34')).toMatchObject({ status: 'pending', release: null });
    });

    it('sets a stale "importing" status back after a crash', async () => {
      publish('2026-12-16.0', { 'IT-34': regionFile('IT-34', '2026-12-16.0', [row('aaaaaaaa-0001', 'Uno')]) });
      await service.setRegions(['IT-34']);
      await service.settled();
      await fx.database.db.update(overtureRegions).set({ status: 'importing' });
      await service.sync();
      expect(await regionRow('IT-34')).toMatchObject({ status: 'ok', release: '2026-12-16.0' });
    });

    it('a restore marks every region to import again', async () => {
      publish('2026-12-16.0', { 'IT-34': regionFile('IT-34', '2026-12-16.0', [row('aaaaaaaa-0001', 'Uno')]) });
      await service.setRegions(['IT-34']);
      await service.settled();
      await fx.database.db.delete(overturePlaces); // what a restore leaves
      await service.resetAfterRestore();
      await service.settled();
      expect(await regionRow('IT-34')).toMatchObject({ status: 'ok', release: '2026-12-16.0', count: 1 });
      expect((await places()).map((p) => p.id)).toEqual(['aaaaaaaa-0001']);
    });
  });

  describe('search merged into the suggestions', () => {
    const seed = async () => {
      publish('2026-12-16.0', {
        'IT-34': regionFile('IT-34', '2026-12-16.0', [
          // same place as the Photon result: dropped
          row('aaaaaaaa-0001', 'Pizzeria Sorbillo Zzyzx', { lat: 40.8509, lng: 14.2552, city: 'Napoli' }),
          row('aaaaaaaa-0002', 'Trattoria Zzyzx', { addr: 'Via Roma 1', city: 'Padova', pc: '35100' }),
          row('aaaaaaaa-0003', 'Osteria Altro', { city: 'Padova' }),
          row('aaaaaaaa-0004', '100% Zzyzx_bar', { city: 'Padova', cat: 'bar' }),
        ]),
      });
      await service.setRegions(['IT-34']);
      await service.settled();
    };

    it('adds Overture venues after the Photon ones, without the duplicate', async () => {
      await seed();
      const { agent } = await loginUser(t);
      const res = await agent.get<GeocodeResponse>('/api/geocode/suggest?q=Zzyzx');
      expect(res.status).toBe(200);
      expect(res.body.results[0]!.name).toBe('Pizzeria Sorbillo');
      expect(
        res.body.results
          .slice(1)
          .map((r) => r.name)
          .sort(),
      ).toEqual(['100% Zzyzx_bar', 'Trattoria Zzyzx']);
      expect(res.body.results.find((r) => r.name === 'Trattoria Zzyzx')).toEqual({
        label: 'Trattoria Zzyzx, Via Roma 1, 35100 Padova, Veneto, Italia',
        name: 'Trattoria Zzyzx',
        kind: 'amenity:restaurant',
        cuisine: 'pizza',
        lat: 45.4,
        lng: 11.9,
        city: 'Padova',
        address: 'Via Roma 1',
        country: 'IT',
        source: 'overture',
      });
      expect(res.body.results[0]).not.toHaveProperty('source');
    });

    it('matches every word, ignores accents and treats % and _ as plain characters', async () => {
      await seed();
      const { agent } = await loginUser(t);
      const names = async (q: string) => {
        t.clock.advance(400);
        return (await agent.get<GeocodeResponse>(`/api/geocode/suggest?q=${encodeURIComponent(q)}`)).body.results
          .filter((r) => r.source === 'overture')
          .map((r) => r.name);
      };
      expect(await names('trattoria padova')).toEqual(['Trattoria Zzyzx']);
      expect(await names('TRATTORÌA zzyzx')).toEqual(['Trattoria Zzyzx']);
      expect(await names('trattoria napoli')).toEqual([]);
      expect(await names('100% zzyzx_b')).toEqual(['100% Zzyzx_bar']);
      expect(await names('zz%z')).toEqual([]);
      expect(await names('zzyzx_ba')).toEqual(['100% Zzyzx_bar']);
      expect(await names('zzyz_x')).toEqual([]);
    });

    it('merges into the Nominatim search too', async () => {
      await seed();
      const { agent } = await loginUser(t);
      const res = await agent.get<GeocodeResponse>('/api/geocode?q=Trattoria%20Zzyzx');
      expect(res.status).toBe(200);
      expect(res.body.results.map((r) => r.name)).toEqual(['Via Zzyzx', 'Trattoria Zzyzx']);
    });

    it('never caches the Overture part with the upstream one', async () => {
      await seed();
      const { agent } = await loginUser(t);
      const first = await agent.get<GeocodeResponse>('/api/geocode/suggest?q=Osteria');
      expect(first.body.results.map((r) => r.name)).toEqual(['Pizzeria Sorbillo', 'Osteria Altro']);
      await fx.database.db.delete(overturePlaces).where(eq(overturePlaces.id, 'aaaaaaaa-0003'));
      photonBehaviour = 'down'; // proves the upstream part comes from its cache
      t.clock.advance(400);
      const second = await agent.get<GeocodeResponse>('/api/geocode/suggest?q=Osteria');
      expect(second.status).toBe(200);
      expect(second.body.results.map((r) => r.name)).toEqual(['Pizzeria Sorbillo']);
    });

    it('answers with the Overture venues when the geocoder is down, and 503 when they find nothing', async () => {
      await seed();
      const { agent } = await loginUser(t);
      photonBehaviour = 'down';
      const res = await agent.get<GeocodeResponse>('/api/geocode/suggest?q=Zzyzx%20Trattoria');
      expect(res.status).toBe(200);
      expect(res.body.results.map((r) => r.name)).toEqual(['Trattoria Zzyzx']);
      t.clock.advance(400);
      const none = await agent.get('/api/geocode/suggest?q=Qwertyuiop');
      expect([none.status, none.body.error?.code]).toEqual([503, 'geocoder_unavailable']);
    });

    it('keeps the 429 of the upstream limits', async () => {
      await seed();
      const { agent } = await loginUser(t);
      expect((await agent.get('/api/geocode/suggest?q=Zzyzx%20limite')).status).toBe(200);
      // Two can wait for their turn, the third cannot.
      const quick = await Promise.all(
        ['bar', 'pub', 'osteria'].map((q) => agent.get(`/api/geocode/suggest?q=Zzyzx%20${q}`)),
      );
      expect(quick.map((r) => r.status).sort()).toEqual([200, 200, 429]);
    });

    it('does not even query Overture while nothing has been imported', async () => {
      // a venue in the table but no region imported yet (first import still running)
      await fx.database.db.insert(overturePlaces).values({
        id: 'aaaaaaaa-0005',
        region: 'IT-34',
        name: 'Fantasma Zzyzx',
        kind: 'amenity:bar',
        lat: 1,
        lng: 1,
        searchText: 'fantasma zzyzx',
      });
      const { agent } = await loginUser(t);
      const res = await agent.get<GeocodeResponse>('/api/geocode/suggest?q=Fantasma%20Zzyzx');
      expect(res.body.results.map((r) => r.name)).toEqual(['Pizzeria Sorbillo']);
    });
  });

  describe('admin API', () => {
    it('is for admins only, and needs a fresh re-authentication to change anything', async () => {
      expect((await t.agent().get('/api/admin/overture')).status).toBe(401);
      const user = await loginUser(t);
      await elevate(user.agent, user.password);
      expect((await user.agent.get('/api/admin/overture')).status).toBe(403);
      expect((await user.agent.put('/api/admin/overture/regions', { regions: ['IT-34'] })).status).toBe(403);
      expect((await user.agent.post('/api/admin/overture/refresh', {})).status).toBe(403);

      const admin = await loginAdmin(t);
      t.clock.advance(11 * 60_000); // the re-authentication of the 2FA setup has expired
      expect((await admin.agent.get('/api/admin/overture')).status).toBe(200);
      for (const res of [
        await admin.agent.put('/api/admin/overture/regions', { regions: ['IT-34'] }),
        await admin.agent.post('/api/admin/overture/refresh', {}),
      ]) {
        expect([res.status, res.body.error?.code]).toEqual([403, 'auth.reauth_required']);
      }
      expect(await fx.database.db.select().from(overtureRegions)).toEqual([]);
    });

    it('picks regions, shows the status, refreshes, and writes the audit log', async () => {
      publish('2026-12-16.0', {
        'IT-34': regionFile('IT-34', '2026-12-16.0', [row('aaaaaaaa-0001', 'Uno')]),
        'IT-62': regionFile('IT-62', '2026-12-16.0', []),
      });
      const admin = await loginAdmin(t);
      await elevate(admin.agent, admin.password, admin.secret);
      const audits = async (action: string) =>
        (await fx.database.db.select().from(auditLog).where(eq(auditLog.action, action))).filter(
          (e) => e.actorId === admin.id,
        );

      const put = await admin.agent.put<OvertureStatusDto>('/api/admin/overture/regions', {
        regions: ['IT-62', 'IT-34'],
      });
      expect(put.status).toBe(200);
      // listed in the order of the regions table of the contract
      expect(put.body.regions.map((r) => r.code)).toEqual(['IT-62', 'IT-34']);
      await service.settled();
      const got = await admin.agent.get<OvertureStatusDto>('/api/admin/overture');
      expect(got.body).toMatchObject({ latestRelease: '2026-12-16.0' });
      expect(got.body.checkedAt).toEqual(expect.any(String));
      expect(got.body.regions).toEqual([
        {
          code: 'IT-62',
          status: 'ok',
          release: '2026-12-16.0',
          count: 0,
          importedAt: expect.any(String),
          errorCode: null,
        },
        {
          code: 'IT-34',
          status: 'ok',
          release: '2026-12-16.0',
          count: 1,
          importedAt: expect.any(String),
          errorCode: null,
        },
      ]);
      const [changed] = await audits('overture.regions_changed');
      expect(changed).toMatchObject({
        targetType: 'overture',
        result: 'ok',
        metadata: { added: ['IT-62', 'IT-34'], removed: [] },
      });

      // same set again: no new audit entry; one region less: removed
      await admin.agent.put('/api/admin/overture/regions', { regions: ['IT-62', 'IT-34'] });
      expect(await audits('overture.regions_changed')).toHaveLength(1);
      await admin.agent.put('/api/admin/overture/regions', { regions: ['IT-34'] });
      await service.settled();
      expect((await audits('overture.regions_changed')).map((e) => e.metadata)).toContainEqual({
        added: [],
        removed: ['IT-62'],
      });
      expect((await admin.agent.get<OvertureStatusDto>('/api/admin/overture')).body.regions).toHaveLength(1);

      publish('2026-12-17.0', { 'IT-34': regionFile('IT-34', '2026-12-17.0', [row('aaaaaaaa-0002', 'Due')]) });
      const refresh = await admin.agent.post<OvertureStatusDto>('/api/admin/overture/refresh', {});
      expect(refresh.status).toBe(202);
      await service.settled();
      expect((await admin.agent.get<OvertureStatusDto>('/api/admin/overture')).body.regions[0]).toMatchObject({
        release: '2026-12-17.0',
        count: 1,
      });
      expect(await audits('overture.refresh_requested')).toHaveLength(1);
    });

    it('validates the body', async () => {
      const admin = await loginAdmin(t);
      await elevate(admin.agent, admin.password, admin.secret);
      for (const body of [
        {},
        { regions: ['IT-99'] },
        { regions: ['IT-34', 'IT-34'] },
        { regions: 'IT-34' },
        { regions: [], extra: 1 },
      ]) {
        const res = await admin.agent.put('/api/admin/overture/regions', body);
        expect([res.status, res.body.error?.code], JSON.stringify(body)).toEqual([400, 'validation']);
      }
      const empty = await admin.agent.put<OvertureStatusDto>('/api/admin/overture/regions', { regions: [] });
      expect(empty.status).toBe(200);
      expect(empty.body.regions).toEqual([]);
    });
  });
});
