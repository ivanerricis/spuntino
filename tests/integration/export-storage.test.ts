import { rm } from 'node:fs/promises';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AdminUserDto } from '@shared/admin';
import type { ProfileDto } from '@shared/profile';
import { auditLog, placePhotos, placeVisits, users } from '../../src/server/db/schema';
import { placePhotoFiles } from '../../src/server/media/storage';
import {
  addVisit,
  createPlace,
  elevate,
  loginAdmin,
  loginUser,
  makeImage,
  seededSub,
  setupApi,
  type ApiFixture,
} from './helpers/api';
import { readZip } from './helpers/read-zip';
import { testDatabaseUrl } from './helpers/db';

describe.skipIf(!testDatabaseUrl)('export with files, space used and its limit', { timeout: 60_000 }, () => {
  let fx: ApiFixture;
  let pizzeria: string;
  let image: Buffer;
  beforeAll(async () => {
    fx = await setupApi();
    pizzeria = await seededSub(fx.t, 'pizzeria');
    image = await makeImage('jpeg');
  }, 60_000);
  afterAll(async () => fx?.close());

  type Agent = Awaited<ReturnType<typeof loginUser>>['agent'];
  const photo = (agent: Agent, placeId: string) => agent.upload(`/api/places/${placeId}/photos`, image);
  const receipt = (agent: Agent, visitId: string) =>
    agent.upload(`/api/visits/${visitId}/receipt`, image, { method: 'PUT' });
  const usage = async (agent: Agent) => (await agent.get<ProfileDto>('/api/profile')).body.storage;
  const limit = (id: string, mb: number | null) =>
    fx.t.db.update(users).set({ storageLimitMb: mb }).where(eq(users.id, id));

  describe('GET /api/profile/export?format=zip', () => {
    it('holds the data, the photos and the receipts, only mine, each where the data says', async () => {
      const { agent } = await loginUser(fx.t);
      const a = await createPlace(agent, pizzeria, { name: 'Da Gino / Centro' });
      fx.t.clock.advance(1000); // Folders are numbered from the oldest place.
      const b = await createPlace(agent, pizzeria, { name: 'da gino  centro' });
      await photo(agent, a.id);
      await photo(agent, b.id);
      const { visit } = await addVisit(agent, a.id, { visitedOn: '2026-01-15' });
      await agent.upload(`/api/visits/${visit.id}/photos`, image);
      await receipt(agent, visit.id);
      const other = await loginUser(fx.t);
      await photo(other.agent, (await createPlace(other.agent, pizzeria, { name: 'Non mio' })).id);

      const res = await agent.raw('GET', '/api/profile/export?format=zip');
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe('application/zip');
      expect(res.headers.get('content-disposition')).toMatch(/attachment; filename="spuntino-.+\.zip"/);
      const files = new Map(readZip(res.bytes).map((f) => [f.name, f.data]));
      expect([...files.keys()].sort()).toEqual([
        'dati.json',
        'foto/Da Gino Centro/01.webp',
        'foto/Da Gino Centro/2026-01-15/01.webp',
        'foto/Da Gino Centro/2026-01-15/scontrino.webp',
        'foto/da gino centro (2)/01.webp',
      ]);
      const data = JSON.parse(files.get('dati.json')!.toString()) as {
        places: {
          category: string;
          categoryName: string;
          photos: { file: string; bytes: number }[];
          visits: { receipt: { file: string } }[];
        }[];
      };
      expect(data.places[0]).toMatchObject({ category: 'categories.pizzeria', categoryName: 'Pizzeria' });
      for (const p of data.places.flatMap((x) => x.photos)) expect(files.get(p.file)).toHaveLength(p.bytes);
      expect(files.has(data.places[0]!.visits[0]!.receipt.file)).toBe(true);
    });

    it('leaves out a photo the server no longer has, and says so', async () => {
      const { agent } = await loginUser(fx.t);
      const p = await createPlace(agent, pizzeria, { name: 'Persa' });
      await photo(agent, p.id);
      const [row] = await fx.t.db.select().from(placePhotos).where(eq(placePhotos.placeId, p.id));
      await rm(placePhotoFiles(fx.uploadsDir, p.id, row!.fileKey).full);
      const files = readZip((await agent.raw('GET', '/api/profile/export?format=zip')).bytes);
      expect(files.map((f) => f.name)).toEqual(['dati.json']);
      expect(JSON.parse(files[0]!.data.toString())).toMatchObject({ places: [{ photos: [{ file: null }] }] });
    });

    it('names the categories in the language of the user; the JSON alone has no file names', async () => {
      const { agent } = await loginUser(fx.t);
      await agent.put('/api/auth/locale', { locale: 'en' });
      const p = await createPlace(agent, await seededSub(fx.t, 'gelateria'));
      await photo(agent, p.id);
      const { body } = await agent.get<{ places: { categoryName: string; photos: object[] }[] }>('/api/profile/export');
      expect(body.places[0]!.categoryName).toBe('Ice cream shop');
      expect(body.places[0]!.photos[0]).not.toHaveProperty('file');
      expect((await agent.get('/api/profile/export?format=rar')).status).toBe(400);
    });
  });

  describe('space for photos and receipts', () => {
    it('counts photos and receipts, the trash included, without a limit by default', async () => {
      const { agent } = await loginUser(fx.t);
      expect(await usage(agent)).toEqual({ usedBytes: 0, limitBytes: null });
      const p = await createPlace(agent, pizzeria);
      await photo(agent, p.id);
      const { visit } = await addVisit(agent, p.id);
      await receipt(agent, visit.id);
      const [ph] = await fx.t.db.select().from(placePhotos).where(eq(placePhotos.placeId, p.id));
      const [v] = await fx.t.db.select().from(placeVisits).where(eq(placeVisits.id, visit.id));
      const usedBytes = ph!.sizeBytes + v!.receiptSize!;
      expect(await usage(agent)).toEqual({ usedBytes, limitBytes: null });
      await agent.raw('DELETE', `/api/places/${p.id}`);
      expect(await usage(agent)).toEqual({ usedBytes, limitBytes: null });
    });

    it('refuses photos and receipts past the limit, even two at once on different places', async () => {
      const { agent, id } = await loginUser(fx.t);
      const [a, b] = [await createPlace(agent, pizzeria), await createPlace(agent, pizzeria)];
      const { visit } = await addVisit(agent, a.id);
      await photo(agent, a.id);
      await limit(id, 1);
      // Room for one more photo of this size, not for two.
      const size = (await usage(agent)).usedBytes;
      await fx.t.db
        .update(placePhotos)
        .set({ sizeBytes: 1_000_000 - size - Math.floor(size / 2) })
        .where(eq(placePhotos.placeId, a.id));
      const both = await Promise.all([photo(agent, a.id), photo(agent, b.id)]);
      expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(both.find((r) => r.status === 409)!.json().error?.code).toBe('storage_limit');
      const over = await receipt(agent, visit.id);
      expect([over.status, over.json().error?.code]).toEqual([409, 'storage_limit']);
      expect((await usage(agent)).usedBytes).toBeLessThanOrEqual(1_000_000);
    });

    it('lets a receipt be replaced by one that takes no more space, even over the limit', async () => {
      const { agent, id } = await loginUser(fx.t);
      const p = await createPlace(agent, pizzeria);
      const { visit } = await addVisit(agent, p.id);
      expect((await receipt(agent, visit.id)).status).toBe(200);
      await photo(agent, p.id);
      await fx.t.db.update(placePhotos).set({ sizeBytes: 2_000_000 }).where(eq(placePhotos.placeId, p.id));
      await limit(id, 1);
      expect((await receipt(agent, visit.id)).status).toBe(200);
      expect((await photo(agent, p.id)).status).toBe(409);
    });

    it('is set by an admin who has just signed in again, and noted in the log', async () => {
      const admin = await loginAdmin(fx.t);
      const u = await loginUser(fx.t);
      const url = `/api/admin/users/${u.id}/storage-limit`;
      expect((await u.agent.put(url, { limitMb: 5 })).status).toBe(403);
      expect((await admin.agent.put(url, { limitMb: 5 })).body.error?.code).toBe('auth.reauth_required');
      await elevate(admin.agent, admin.password, admin.secret);
      for (const limitMb of [0, 1.5, 'x', 1_000_001])
        expect((await admin.agent.put(url, { limitMb })).status).toBe(400);
      const set = await admin.agent.put<AdminUserDto>(url, { limitMb: 5 });
      expect(set.body).toMatchObject({ storageLimitMb: 5, storageUsedBytes: 0 });
      await admin.agent.put(url, { limitMb: 5 });
      expect(await usage(u.agent)).toEqual({ usedBytes: 0, limitBytes: 5_000_000 });
      const log = await fx.t.db.select().from(auditLog).where(eq(auditLog.targetId, u.id));
      const changes = log.filter((e) => e.action === 'user.storage_limit_changed');
      expect(changes).toHaveLength(1);
      expect(changes[0]!.metadata).toEqual({ from: null, to: 5 });
      expect((await admin.agent.put<AdminUserDto>(url, { limitMb: null })).body.storageLimitMb).toBeNull();
    });
  });
});
