import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PhotoDto, PlaceDto, PlaceListResponse, TopPlacesResponse } from '@shared/places';
import { VISIT_PHOTOS_MAX, type ReceiptDto, type VisitDto } from '@shared/visits';
import { placeVisits, places } from '../../src/server/db/schema';
import { purgeTrashedPlaces } from '../../src/server/maintenance';
import { DAY } from './helpers/auth';
import {
  addVisit,
  createPlace,
  loginUser,
  makeImage,
  seededSub,
  setupApi,
  updateBody,
  type ApiFixture,
} from './helpers/api';
import { testDatabaseUrl } from './helpers/db';

type Agent = Awaited<ReturnType<typeof loginUser>>['agent'];

describe.skipIf(!testDatabaseUrl)('visits', { timeout: 60_000 }, () => {
  let fx: ApiFixture;
  let pizzeria: string;
  beforeAll(async () => {
    fx = await setupApi();
    pizzeria = await seededSub(fx.t, 'pizzeria');
  }, 60_000);
  afterAll(async () => fx?.close());

  const getPlace = async (agent: Agent, id: string) => (await agent.get<PlaceDto>(`/api/places/${id}`)).body;
  const placeFiles = async (placeId: string) =>
    (await readdir(path.join(fx.uploadsDir, 'places', placeId)).catch(() => [] as string[])).sort();
  const photo = () => makeImage('jpeg', { width: 64, height: 48 });
  const uploadVisitPhoto = (agent: Agent, visitId: string, data: Buffer) =>
    agent.upload(`/api/visits/${visitId}/photos`, data);
  const uploadReceipt = (agent: Agent, visitId: string, data: Buffer) =>
    agent.upload(`/api/visits/${visitId}/receipt`, data, { method: 'PUT' });

  it('requires a session on every route', async () => {
    const a = fx.t.agent();
    const id = '019a0000-0000-7000-8000-000000000000';
    for (const [m, u] of [
      ['POST', `/api/places/${id}/visits`],
      ['DELETE', `/api/places/${id}/visits`],
      ['PUT', `/api/visits/${id}`],
      ['DELETE', `/api/visits/${id}`],
      ['POST', `/api/visits/${id}/photos`],
      ['PUT', `/api/visits/${id}/photos/order`],
      ['PUT', `/api/visits/${id}/receipt`],
      ['DELETE', `/api/visits/${id}/receipt`],
      ['GET', `/api/visits/${id}/receipt`],
      ['DELETE', `/api/photos/${id}`],
      ['GET', '/api/places/top'],
    ] as const) {
      // Upload routes insist on multipart before anything else.
      const res =
        /\/(photos|receipt)$/.test(u) && m !== 'GET' && m !== 'DELETE'
          ? await a.upload(u, Buffer.from('x'), { method: m })
          : await a.send(m, u, m === 'GET' || m === 'DELETE' ? undefined : {});
      expect(res.status, `${m} ${u}`).toBe(401);
    }
  });

  describe('visit CRUD and the derived fields of the place', () => {
    it('recomputes status, average rating, last day and count on every write', async () => {
      const { agent } = await loginUser(fx.t);
      const p = await createPlace(agent, pizzeria, { name: 'Da Gigi' });
      expect(p).toMatchObject({ status: 'to_visit', rating: null, visitCount: 0, lastVisitedOn: null, visits: [] });

      const first = await addVisit(agent, p.id, { rating: 4, visitedOn: '2024-05-01' });
      expect(first.place).toMatchObject({ status: 'visited', rating: 4, visitCount: 1, lastVisitedOn: '2024-05-01' });
      expect(first.visit).toMatchObject({
        placeId: p.id,
        rating: 4,
        visitedOn: '2024-05-01',
        photos: [],
        receipt: null,
      });

      // (8 + 7) / 2 = 7.5 halves: rounds up to 4 stars
      const second = await addVisit(agent, p.id, { rating: 3.5, visitedOn: '2024-03-01' });
      expect(second.place).toMatchObject({ rating: 4, visitCount: 2, lastVisitedOn: '2024-05-01' });
      // newest day first
      expect(second.place.visits.map((v) => v.visitedOn)).toEqual(['2024-05-01', '2024-03-01']);

      // (8 + 7 + 3) / 3 = 6 halves = 3 stars; an undated visit goes last and never sets the day
      const third = await addVisit(agent, p.id, { rating: 1.5 });
      expect(third.place).toMatchObject({ rating: 3, visitCount: 3, lastVisitedOn: '2024-05-01' });
      expect(third.place.visits.map((v) => v.visitedOn)).toEqual(['2024-05-01', '2024-03-01', null]);

      const edited = await agent.put<{ place: PlaceDto; visit: VisitDto }>(`/api/visits/${first.visit.id}`, {
        rating: 5,
        visitedOn: '2024-06-10',
        review: 'Perfetta',
      });
      expect(edited.status).toBe(200);
      expect(edited.body.visit).toMatchObject({ rating: 5, visitedOn: '2024-06-10', review: 'Perfetta' });
      // (10 + 7 + 3) / 3 = 6.67 -> 7 halves = 3.5 stars
      expect(edited.body.place).toMatchObject({ rating: 3.5, lastVisitedOn: '2024-06-10' });

      const del = await agent.del<PlaceDto>(`/api/visits/${third.visit.id}`);
      expect(del.status).toBe(200);

      expect(del.body).toMatchObject({ visitCount: 2, rating: 4.5 }); // (10 + 7) / 2 = 8.5 -> 9 halves
    });

    it('stores spending per visit and averages it per currency', async () => {
      const { agent } = await loginUser(fx.t);
      const p = await createPlace(agent, pizzeria);
      await addVisit(agent, p.id, { spent: 10 });
      await addVisit(agent, p.id, { spent: 15.5 });
      await addVisit(agent, p.id, { spent: 20, currency: 'USD' });
      const last = await addVisit(agent, p.id, { review: 'senza conto' });
      expect(last.visit).toMatchObject({ spent: null, currency: null });
      const { spending, visits } = await getPlace(agent, p.id);
      expect(spending).toEqual([
        { currency: 'EUR', average: 12.75, count: 2 },
        { currency: 'USD', average: 20, count: 1 },
      ]);
      expect(visits.find((v) => v.spent === 15.5)).toMatchObject({ currency: 'EUR' });
      const [row] = await fx.t.db.select().from(placeVisits).where(eq(placeVisits.id, last.visit.id));
      expect(row).toMatchObject({ spentCents: null, currency: null });
    });

    it.each([
      ['no rating', {}, 'rating'],
      ['rating 0', { rating: 0 }, 'rating'],
      ['rating 5.5', { rating: 5.5 }, 'rating'],
      ['rating 4.2', { rating: 4.2 }, 'rating'],
      ['future day', { rating: 3, visitedOn: '2999-01-01' }, 'visitedOn'],
      ['bad currency', { rating: 3, spent: 3, currency: 'euro' }, 'currency'],
      ['negative spent', { rating: 3, spent: -2 }, 'spent'],
      ['sub-cent spent', { rating: 3, spent: 1.234 }, 'spent'],
      ['review too long', { rating: 3, review: 'x'.repeat(5001) }, 'review'],
      ['unknown field', { rating: 3, surprise: 1 }, 'body'],
    ])('rejects %s', async (_label, body, field) => {
      const { agent } = await loginUser(fx.t);
      const p = await createPlace(agent, pizzeria);
      const res = await agent.post(`/api/places/${p.id}/visits`, body);
      expect([res.status, res.body.error?.code]).toEqual([400, 'validation']);
      expect(Object.keys(res.body.error?.fields ?? {}), JSON.stringify(res.body.error)).toContain(field);
      expect((await getPlace(agent, p.id)).visitCount).toBe(0);
    });

    it('defaults the currency to EUR and drops it without an amount', async () => {
      const { agent } = await loginUser(fx.t);
      const p = await createPlace(agent, pizzeria);
      expect((await addVisit(agent, p.id, { spent: 8 })).visit).toMatchObject({ spent: 8, currency: 'EUR' });
      expect((await addVisit(agent, p.id, { currency: 'USD' })).visit).toMatchObject({ spent: null, currency: null });
    });

    it('deleting the last visit brings the place back to "to visit" and removes its files', async () => {
      const { agent } = await loginUser(fx.t);
      const p = await createPlace(agent, pizzeria);
      const { visit } = await addVisit(agent, p.id, { rating: 5, visitedOn: '2024-01-01' });
      const other = await addVisit(agent, p.id, { rating: 3 });
      const ph = (await uploadVisitPhoto(agent, visit.id, await photo())).json() as unknown as PhotoDto;
      expect(ph.id).toBeTruthy();
      expect((await uploadReceipt(agent, visit.id, await photo())).status).toBe(200);
      expect(await placeFiles(p.id)).toHaveLength(4); // photo + thumb, receipt + thumb

      const afterFirst = await agent.del<PlaceDto>(`/api/visits/${visit.id}`);
      expect(afterFirst.body).toMatchObject({ status: 'visited', visitCount: 1, rating: 3 });
      expect(await placeFiles(p.id)).toEqual([]);
      expect((await agent.raw('GET', ph.url)).status).toBe(404);

      const last = await agent.del<PlaceDto>(`/api/visits/${other.visit.id}`);
      expect(last.body).toMatchObject({
        status: 'to_visit',
        rating: null,
        visitCount: 0,
        lastVisitedOn: null,
        visits: [],
        spending: [],
      });
      expect((await agent.del(`/api/visits/${other.visit.id}`)).status).toBe(404);
    });

    it('DELETE /places/:id/visits removes every visit, photo and receipt but keeps the place photos', async () => {
      const { agent } = await loginUser(fx.t);
      const p = await createPlace(agent, pizzeria);
      expect((await agent.upload(`/api/places/${p.id}/photos`, await photo())).status).toBe(201);
      const a = await addVisit(agent, p.id);
      const b = await addVisit(agent, p.id);
      await uploadVisitPhoto(agent, a.visit.id, await photo());
      await uploadReceipt(agent, b.visit.id, await photo());
      expect(await placeFiles(p.id)).toHaveLength(6);

      const res = await agent.del<PlaceDto>(`/api/places/${p.id}/visits`);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ status: 'to_visit', visitCount: 0, rating: null, visits: [] });
      expect(res.body.photos).toHaveLength(1);
      expect(await placeFiles(p.id)).toHaveLength(2);
      // nothing left to delete: still fine
      expect((await agent.del(`/api/places/${p.id}/visits`)).status).toBe(200);
    });

    it('a place update never touches the visits; trashed places are read-only', async () => {
      const { agent } = await loginUser(fx.t);
      const p = await createPlace(agent, pizzeria, { name: 'Prima' });
      const { visit } = await addVisit(agent, p.id, { rating: 4.5 });
      const put = await agent.put<PlaceDto>(
        `/api/places/${p.id}`,
        updateBody(pizzeria, { name: 'Dopo', notes: 'nota' }),
      );
      expect(put.body).toMatchObject({ name: 'Dopo', notes: 'nota', rating: 4.5, visitCount: 1, status: 'visited' });
      expect(put.body.visits.map((v) => v.id)).toEqual([visit.id]);

      await agent.del(`/api/places/${p.id}`);
      expect((await agent.post(`/api/places/${p.id}/visits`, { rating: 3 })).status).toBe(404);
      expect((await agent.put(`/api/visits/${visit.id}`, { rating: 3 })).status).toBe(404);
      expect((await agent.del(`/api/visits/${visit.id}`)).status).toBe(404);
      expect((await agent.del(`/api/places/${p.id}/visits`)).status).toBe(404);
      expect((await uploadVisitPhoto(agent, visit.id, await photo())).status).toBe(404);
      // ...but the trashed detail still shows them, and restore brings everything back
      expect((await getPlace(agent, p.id)).visits).toHaveLength(1);
      expect((await agent.post<PlaceDto>(`/api/places/${p.id}/restore`)).body).toMatchObject({ visitCount: 1 });
    });

    it('another user (or a missing id) always gets 404', async () => {
      const owner = await loginUser(fx.t);
      const intruder = await loginUser(fx.t);
      const p = await createPlace(owner.agent, pizzeria);
      const { visit } = await addVisit(owner.agent, p.id);
      await uploadReceipt(owner.agent, visit.id, await photo());
      const missing = '019a0000-0000-7000-8000-000000000000';
      const calls: [string, string, unknown?][] = [
        ['POST', `/api/places/${p.id}/visits`, { rating: 3 }],
        ['DELETE', `/api/places/${p.id}/visits`],
        ['PUT', `/api/visits/${visit.id}`, { rating: 3 }],
        ['DELETE', `/api/visits/${visit.id}`],
        ['PUT', `/api/visits/${visit.id}/photos/order`, { ids: [missing] }],
        ['DELETE', `/api/visits/${visit.id}/receipt`],
        ['GET', `/api/visits/${visit.id}/receipt`],
        ['GET', `/api/visits/${visit.id}/receipt?size=thumb`],
      ];
      for (const [method, url, body] of calls) {
        const real = await intruder.agent.send(method, url, body);
        const fake = await intruder.agent.send(method, url.replace(/[0-9a-f-]{36}/, missing), body);
        expect([real.status, real.body.error?.code], `${method} ${url}`).toEqual([404, 'not_found']);
        expect(real.body.error?.message).toBe(fake.body.error?.message);
      }
      expect((await uploadVisitPhoto(intruder.agent, visit.id, await photo())).status).toBe(404);
      expect((await uploadReceipt(intruder.agent, visit.id, await photo())).status).toBe(404);
      expect((await getPlace(owner.agent, p.id)).visitCount).toBe(1);
    });
  });

  describe('visit photos', () => {
    it('allows 10 photos per visit, refuses the 11th, and counts them apart from the place photos', async () => {
      const { agent } = await loginUser(fx.t);
      const p = await createPlace(agent, pizzeria);
      const a = await addVisit(agent, p.id);
      const b = await addVisit(agent, p.id);
      const data = await photo();
      for (let i = 0; i < VISIT_PHOTOS_MAX; i++) {
        expect((await uploadVisitPhoto(agent, a.visit.id, data)).status, `visit photo ${i}`).toBe(201);
      }
      const over = await uploadVisitPhoto(agent, a.visit.id, data);
      expect([over.status, over.json().error?.code]).toEqual([409, 'photos_limit']);
      // the other visit and the place itself still have their own 10 slots
      expect((await uploadVisitPhoto(agent, b.visit.id, data)).status).toBe(201);
      expect((await agent.upload(`/api/places/${p.id}/photos`, data)).status).toBe(201);

      const detail = await getPlace(agent, p.id);
      expect(detail.photos).toHaveLength(1); // the place's own photo only
      expect(detail.visits.find((v) => v.id === a.visit.id)!.photos).toHaveLength(VISIT_PHOTOS_MAX);
      expect(detail.visits.find((v) => v.id === b.visit.id)!.photos).toHaveLength(1);
    });

    it('reorders the photos of a visit, rejects foreign or incomplete lists, and deletes through /api/photos/:id', async () => {
      const { agent } = await loginUser(fx.t);
      const p = await createPlace(agent, pizzeria);
      const { visit } = await addVisit(agent, p.id);
      const own = (await agent.upload(`/api/places/${p.id}/photos`, await photo())).json() as unknown as PhotoDto;
      const ids: string[] = [];
      for (let i = 0; i < 3; i++) {
        ids.push(((await uploadVisitPhoto(agent, visit.id, await photo())).json() as unknown as PhotoDto).id);
      }
      const reversed = [...ids].reverse();
      const ok = await agent.put<{ photos: PhotoDto[] }>(`/api/visits/${visit.id}/photos/order`, { ids: reversed });
      expect(ok.body.photos.map((x) => x.id)).toEqual(reversed);
      expect((await getPlace(agent, p.id)).visits[0]!.photos.map((x) => x.id)).toEqual(reversed);
      for (const bad of [[ids[0]], [...ids, own.id], [ids[0], ids[0], ids[1]]]) {
        const res = await agent.put(`/api/visits/${visit.id}/photos/order`, { ids: bad });
        expect([res.status, res.body.error?.code]).toEqual([400, 'validation']);
      }

      // the place photo order route only knows the place's own photos
      const placeOrder = await agent.put<{ photos: PhotoDto[] }>(`/api/places/${p.id}/photos/order`, { ids: [own.id] });
      expect(placeOrder.body.photos.map((x) => x.id)).toEqual([own.id]);

      expect((await agent.del(`/api/photos/${ids[1]}`)).status).toBe(204);
      expect((await agent.del(`/api/photos/${ids[1]}`)).status).toBe(404);
      expect((await getPlace(agent, p.id)).visits[0]!.photos).toHaveLength(2);
      expect((await agent.del(`/api/photos/${own.id}`)).status).toBe(204);
      expect((await getPlace(agent, p.id)).photos).toEqual([]);
    });

    it('serves visit photos only to the owner and uses the latest visit photo as the cover', async () => {
      const owner = await loginUser(fx.t);
      const other = await loginUser(fx.t);
      const p = await createPlace(owner.agent, pizzeria);
      const ownPhoto = (
        await owner.agent.upload(`/api/places/${p.id}/photos`, await photo())
      ).json() as unknown as PhotoDto;
      const old = await addVisit(owner.agent, p.id, { visitedOn: '2023-01-01' });
      const recent = await addVisit(owner.agent, p.id, { visitedOn: '2024-01-01' });
      const empty = await addVisit(owner.agent, p.id, { visitedOn: '2025-01-01' }); // newest, but no photo
      const oldPhoto = (await uploadVisitPhoto(owner.agent, old.visit.id, await photo())).json() as unknown as PhotoDto;
      const recentPhoto = (
        await uploadVisitPhoto(owner.agent, recent.visit.id, await photo())
      ).json() as unknown as PhotoDto;
      expect(empty.visit.photos).toEqual([]);

      expect((await owner.agent.raw('GET', recentPhoto.url)).status).toBe(200);
      expect((await other.agent.raw('GET', recentPhoto.url)).status).toBe(404);

      const list = (await owner.agent.get<PlaceListResponse>('/api/places')).body;
      expect(list.items.find((i) => i.id === p.id)!.cover?.id).toBe(recentPhoto.id);
      await owner.agent.del(`/api/visits/${recent.visit.id}`);
      expect(
        (await owner.agent.get<PlaceListResponse>('/api/places')).body.items.find((i) => i.id === p.id)!.cover?.id,
      ).toBe(oldPhoto.id);
      await owner.agent.del(`/api/visits/${old.visit.id}`);
      expect(
        (await owner.agent.get<PlaceListResponse>('/api/places')).body.items.find((i) => i.id === p.id)!.cover?.id,
      ).toBe(ownPhoto.id);
    });
  });

  describe('receipt', () => {
    it('uploads, serves (full and thumb), replaces and deletes, privately', async () => {
      const owner = await loginUser(fx.t);
      const other = await loginUser(fx.t);
      const p = await createPlace(owner.agent, pizzeria);
      const { visit } = await addVisit(owner.agent, p.id, { spent: 22 });
      expect((await owner.agent.raw('GET', `/api/visits/${visit.id}/receipt`)).status).toBe(404); // none yet

      const input = await makeImage('jpeg', { width: 3000, height: 1000, exif: true });
      const up = await uploadReceipt(owner.agent, visit.id, input);
      expect(up.status).toBe(200);
      const dto = up.json() as unknown as ReceiptDto;
      expect(dto).toEqual({
        width: 2400,
        height: 800,
        url: `/api/visits/${visit.id}/receipt`,
        thumbUrl: `/api/visits/${visit.id}/receipt?size=thumb`,
      });
      expect((await getPlace(owner.agent, p.id)).visits[0]!.receipt).toEqual(dto);

      const full = await owner.agent.raw('GET', dto.url);
      const thumb = await owner.agent.raw('GET', dto.thumbUrl);
      expect([full.status, thumb.status]).toEqual([200, 200]);
      expect(full.headers.get('content-type')).toBe('image/webp');
      expect(full.headers.get('cache-control')).toContain('private');
      expect(full.headers.get('x-content-type-options')).toBe('nosniff');
      expect(thumb.bytes.length).toBeLessThan(full.bytes.length);
      // EXIF/GPS never survive
      expect((await (await import('sharp')).default(full.bytes).metadata()).exif).toBeUndefined();

      // revalidation: the URL is stable, so the browser asks again and gets a cheap 304
      const etag = full.headers.get('etag')!;
      expect(etag).toBeTruthy();
      expect((await owner.agent.raw('GET', dto.url, undefined, { 'If-None-Match': etag })).status).toBe(304);

      expect((await other.agent.raw('GET', dto.url)).status).toBe(404);
      expect((await fx.t.agent().raw('GET', dto.url)).status).toBe(401);

      // replacing removes the old files
      const before = await placeFiles(p.id);
      expect(before).toHaveLength(2);
      const again = await uploadReceipt(owner.agent, visit.id, await makeImage('png', { width: 500, height: 900 }));
      expect(again.status).toBe(200);
      const after = await placeFiles(p.id);
      expect(after).toHaveLength(2);
      expect(after.some((f) => before.includes(f))).toBe(false);
      const second = await owner.agent.raw('GET', dto.url);
      expect(second.headers.get('etag')).not.toBe(etag);
      expect((await owner.agent.raw('GET', dto.url, undefined, { 'If-None-Match': etag })).status).toBe(200);

      expect((await owner.agent.del(`/api/visits/${visit.id}/receipt`)).status).toBe(204);
      expect(await placeFiles(p.id)).toEqual([]);
      expect((await owner.agent.raw('GET', dto.url)).status).toBe(404);
      expect((await owner.agent.del(`/api/visits/${visit.id}/receipt`)).status).toBe(404);
      expect((await getPlace(owner.agent, p.id)).visits[0]!.receipt).toBeNull();
    });

    it('refuses what is not an image, an empty body and the wrong content type', async () => {
      const { agent } = await loginUser(fx.t);
      const p = await createPlace(agent, pizzeria);
      const { visit } = await addVisit(agent, p.id);
      expect((await uploadReceipt(agent, visit.id, Buffer.from('not an image'))).status).toBe(415);
      expect((await agent.put(`/api/visits/${visit.id}/receipt`, {})).status).toBe(415);
      expect((await getPlace(agent, p.id)).visits[0]!.receipt).toBeNull();
      expect(await placeFiles(p.id)).toEqual([]);
    });

    it('trash purge deletes receipt and photo files', async () => {
      const { agent } = await loginUser(fx.t);
      const p = await createPlace(agent, pizzeria);
      const { visit } = await addVisit(agent, p.id);
      await uploadReceipt(agent, visit.id, await photo());
      await uploadVisitPhoto(agent, visit.id, await photo());
      expect(await placeFiles(p.id)).toHaveLength(4);
      await agent.del(`/api/places/${p.id}`);
      const t0 = fx.t.clock.now();
      await fx.t.db
        .update(places)
        .set({ deletedAt: new Date(+t0 - 31 * DAY) })
        .where(eq(places.id, p.id));
      await purgeTrashedPlaces(fx.t.db, fx.uploadsDir, t0);
      expect(await placeFiles(p.id)).toEqual([]);
      expect(await fx.t.db.select().from(placeVisits).where(eq(placeVisits.placeId, p.id))).toEqual([]);
    });
  });

  describe('lists', () => {
    let agent: Agent;
    let ids: Record<string, string>;
    beforeAll(async () => {
      ({ agent } = await loginUser(fx.t));
      const mk = async (name: string, visits: Record<string, unknown>[]) => {
        const p = await createPlace(agent, pizzeria, { name });
        for (const v of visits) await addVisit(agent, p.id, v);
        return p.id;
      };
      ids = {
        // 3 visits, average (8 + 8 + 6) / 3 = 7.33 -> 7 halves = 3.5
        trio: await mk('Trio', [
          { rating: 4, visitedOn: '2024-01-01', review: 'Tiramisu eccezionale' },
          { rating: 4, visitedOn: '2024-02-01' },
          { rating: 3, visitedOn: '2024-03-01' },
        ]),
        // 2 visits, average 5 stars, most recent day
        duo: await mk('Duo', [
          { rating: 5, visitedOn: '2024-09-01' },
          { rating: 5, visitedOn: '2024-08-01' },
        ]),
        // 2 visits, average 2 stars
        pair: await mk('Pair', [
          { rating: 2, visitedOn: '2024-05-01' },
          { rating: 2, visitedOn: '2024-04-01' },
        ]),
        solo: await mk('Solo', [{ rating: 5, visitedOn: '2024-12-01' }]),
        todo: await mk('Todo', []),
      };
    });

    it('sorts by visits (count, rating, last day) and by average rating', async () => {
      const get = async (sort: string) => (await agent.get<PlaceListResponse>(`/api/places?sort=${sort}`)).body.items;
      expect((await get('visits')).map((i) => i.name)).toEqual(['Trio', 'Duo', 'Pair', 'Solo', 'Todo']);
      const rating = (await get('rating')).map((i) => i.name);
      expect(rating.slice(0, 2)).toEqual(['Duo', 'Solo']); // 5 stars, then by name
      expect(rating.slice(2)).toEqual(['Trio', 'Pair', 'Todo']);
      const trio = (await get('visits'))[0]!;
      expect(trio).toMatchObject({ visitCount: 3, rating: 3.5, lastVisitedOn: '2024-03-01', status: 'visited' });
      expect((await get('visited'))[0]!.name).toBe('Solo');
    });

    it('minRating works in half stars on the average', async () => {
      const get = async (qs: string) =>
        (await agent.get<PlaceListResponse>(`/api/places?${qs}&sort=name`)).body.items.map((i) => i.name);
      expect(await get('minRating=3.5')).toEqual(['Duo', 'Solo', 'Trio']);
      expect(await get('minRating=4')).toEqual(['Duo', 'Solo']);
      expect(await get('minRating=2')).toEqual(['Duo', 'Pair', 'Solo', 'Trio']);
      expect(await get('minRating=0.5')).toEqual(['Duo', 'Pair', 'Solo', 'Trio']);
      expect((await agent.get('/api/places?minRating=3.3')).status).toBe(400);
    });

    it('search finds text in a visit review, and stops finding it when the visit goes', async () => {
      const find = async () =>
        (await agent.get<PlaceListResponse>('/api/places?q=tiramisu')).body.items.map((i) => i.name);
      expect(await find()).toEqual(['Trio']);
      const detail = await getPlace(agent, ids.trio!);
      const withReview = detail.visits.find((v) => v.review)!;
      await agent.put(`/api/visits/${withReview.id}`, { rating: 4, visitedOn: withReview.visitedOn, review: 'Pizza' });
      expect(await find()).toEqual([]);
      await agent.put(`/api/visits/${withReview.id}`, {
        rating: 4,
        visitedOn: withReview.visitedOn,
        review: 'Tiramisu',
      });
      expect(await find()).toEqual(['Trio']);
      await agent.del(`/api/visits/${withReview.id}`);
      expect(await find()).toEqual([]);
    });

    it('top places: at least 2 visits, most visited first, at most 3, never trashed', async () => {
      const top = async () => (await agent.get<TopPlacesResponse>('/api/places/top')).body.items.map((i) => i.name);
      // All three have 2 visits (Trio lost one in the search test): best average first
      expect(await top()).toEqual(['Duo', 'Trio', 'Pair']);
      const extra = await createPlace(agent, pizzeria, { name: 'Extra' });
      await addVisit(agent, extra.id, { rating: 5 });
      await addVisit(agent, extra.id, { rating: 5 });
      await addVisit(agent, extra.id, { rating: 5 });
      expect(await top()).toEqual(['Extra', 'Duo', 'Trio']);
      await agent.del(`/api/places/${extra.id}`);
      expect(await top()).toEqual(['Duo', 'Trio', 'Pair']);
    });

    it('the profile counts and the export include the visits', async () => {
      const exported = (await agent.get('/api/profile/export')).body as {
        places: {
          name: string;
          rating: number | null;
          visitCount: number;
          notes: string | null;
          visits: { rating: number; review: string | null; visitedOn: string | null; spent: number | null }[];
        }[];
      };
      const duo = exported.places.find((x) => x.name === 'Duo')!;
      expect(duo).toMatchObject({ rating: 5, visitCount: 2 });
      expect(duo.visits.map((v) => v.visitedOn)).toEqual(['2024-09-01', '2024-08-01']);
      expect(duo.visits[0]).toMatchObject({ rating: 5, review: null, spent: null, currency: null });
      expect(exported.places.find((x) => x.name === 'Todo')!.visits).toEqual([]);
    });
  });
});
