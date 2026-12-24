import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PLACE_PHOTOS_MAX, UPLOAD_MAX_BYTES, type PhotoDto, type PlaceDto } from '@shared/places';
import { placePhotos, places } from '../../src/server/db/schema';
import { removePlaceFiles } from '../../src/server/media/storage';
import { sniffImage } from '../../src/server/media/images';
import { createPlace, loginAdmin, loginUser, makeImage, seededSub, setupApi, type ApiFixture } from './helpers/api';
import { createUser } from './helpers/auth';
import { testDatabaseUrl } from './helpers/db';

describe('sniffImage', () => {
  it('recognises JPEG, PNG and WebP by their magic bytes only', async () => {
    expect(sniffImage(await makeImage('jpeg'))).toBe('jpeg');
    expect(sniffImage(await makeImage('png'))).toBe('png');
    expect(sniffImage(await makeImage('webp'))).toBe('webp');
    expect(sniffImage(Buffer.from('GIF89a......'))).toBeNull();
    expect(sniffImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeNull();
    expect(sniffImage(Buffer.from('RIFF\0\0\0\0WAVE'))).toBeNull();
    expect(sniffImage(Buffer.alloc(0))).toBeNull();
  });
});

describe.skipIf(!testDatabaseUrl)('photos', { timeout: 60_000 }, () => {
  let fx: ApiFixture;
  let pizzeria: string;
  beforeAll(async () => {
    fx = await setupApi();
    pizzeria = await seededSub(fx.t, 'pizzeria');
  }, 60_000);
  afterAll(async () => fx?.close());

  const placeDir = (placeId: string) => path.join(fx.uploadsDir, 'places', placeId);
  const filesOf = async (placeId: string) => readdir(placeDir(placeId)).catch(() => [] as string[]);
  const upload = (agent: Awaited<ReturnType<typeof loginUser>>['agent'], placeId: string, data: Buffer, o = {}) =>
    agent.upload(`/api/places/${placeId}/photos`, data, o);

  it('strips EXIF/GPS, applies the orientation and writes WebP full + thumb', async () => {
    const { agent } = await loginUser(fx.t);
    const p = await createPlace(agent, pizzeria);
    const input = await makeImage('jpeg', { width: 2400, height: 1200, exif: true, orientation: 6 });
    const inMeta = await sharp(input).metadata();
    expect(inMeta.exif).toBeTruthy(); // the input really carries EXIF
    expect(inMeta.orientation).toBe(6);

    const res = await upload(agent, p.id, input);
    expect(res.status).toBe(201);
    const photo = res.json() as unknown as PhotoDto;
    // Orientation 6 = rotate 90deg: the 2400x1200 landscape becomes a portrait, then capped to 1600 on the long side.
    expect(photo).toMatchObject({ width: 800, height: 1600, url: `/api/photos/${photo.id}` });
    expect(photo.thumbUrl).toBe(`/api/photos/${photo.id}?size=thumb`);

    const full = await agent.raw('GET', photo.url);
    const thumb = await agent.raw('GET', photo.thumbUrl);
    for (const [img, long] of [
      [full, 1600],
      [thumb, 480],
    ] as const) {
      expect(img.status).toBe(200);
      const meta = await sharp(img.bytes).metadata();
      expect(meta.format).toBe('webp');
      expect(Math.max(meta.width!, meta.height!)).toBe(long);
      expect(meta.height).toBeGreaterThan(meta.width!); // portrait: orientation applied
      expect(meta.exif).toBeUndefined();
      expect(meta.icc).toBeUndefined();
      expect(meta.xmp).toBeUndefined();
      expect(meta.orientation === undefined || meta.orientation === 1).toBe(true);
      const text = img.bytes.toString('latin1');
      for (const needle of ['EXIF', 'TestCam', 'GPS', 'secret', 'XMP']) expect(text).not.toContain(needle);
    }
    const files = await filesOf(p.id);
    expect(files.sort()).toHaveLength(2);
    expect(files.every((f) => /^[0-9a-f]{32}(\.thumb)?\.webp$/.test(f))).toBe(true);
    expect(files.some((f) => f.endsWith('.tmp'))).toBe(false);
  });

  it('accepts PNG and WebP, never enlarges small images, and lists photos on the place', async () => {
    const { agent } = await loginUser(fx.t);
    const p = await createPlace(agent, pizzeria);
    const png = await upload(agent, p.id, await makeImage('png', { width: 300, height: 200 }), {
      filename: 'a.png',
      type: 'image/png',
    });
    const webp = await upload(agent, p.id, await makeImage('webp', { width: 100, height: 100 }), {
      filename: 'b.webp',
      type: 'image/webp',
    });
    expect([png.status, webp.status]).toEqual([201, 201]);
    expect(png.json()).toMatchObject({ width: 300, height: 200 });
    const detail = (await agent.get<PlaceDto>(`/api/places/${p.id}`)).body;
    expect(detail.photos.map((x) => x.id)).toEqual([png.json().id, webp.json().id]);
    const list = await agent.get<{ items: { cover: PhotoDto | null }[] }>('/api/places');
    expect(list.body.items.find((i) => (i as unknown as { id: string }).id === p.id)?.cover?.id).toBe(png.json().id);
  });

  it('refuses anything that is not a real JPEG/PNG/WebP, whatever the name or type says', async () => {
    const { agent } = await loginUser(fx.t);
    const p = await createPlace(agent, pizzeria);
    const cases: [string, Buffer, string, string][] = [
      ['text as .jpg', Buffer.from('this is not an image at all'), 'photo.jpg', 'image/jpeg'],
      [
        'svg as png',
        Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>'),
        'a.png',
        'image/png',
      ],
      [
        'gif',
        await sharp({ create: { width: 4, height: 4, channels: 3, background: '#fff' } })
          .gif()
          .toBuffer(),
        'a.jpg',
        'image/jpeg',
      ],
      ['truncated jpeg', (await makeImage('jpeg')).subarray(0, 40), 'a.jpg', 'image/jpeg'],
    ];
    for (const [label, data, filename, type] of cases) {
      const res = await upload(agent, p.id, data, { filename, type });
      expect([res.status, res.json().error?.code], label).toEqual([415, 'unsupported_media_type']);
    }
    expect(await filesOf(p.id)).toEqual([]);
    expect((await fx.t.db.select().from(placePhotos).where(eq(placePhotos.placeId, p.id))).length).toBe(0);
  });

  it('validates the multipart body and its size', async () => {
    const { agent } = await loginUser(fx.t);
    const p = await createPlace(agent, pizzeria);
    const url = `/api/places/${p.id}/photos`;
    // no file field, empty file, field that is not a file
    const noFile = new FormData();
    noFile.append('other', 'x');
    expect((await agent.raw('POST', url, noFile)).status).toBe(400);
    const textField = new FormData();
    textField.append('file', 'plain text');
    expect((await agent.raw('POST', url, textField)).status).toBe(400);
    expect((await upload(agent, p.id, Buffer.alloc(0))).status).toBe(400);
    // JSON and other content types are not accepted on the upload route
    expect((await agent.send('POST', url, {})).status).toBe(415);
    expect((await agent.raw('POST', url, 'x', { 'Content-Type': 'text/plain' })).status).toBe(415);
    // slightly over the file limit (inside the multipart allowance), and far over it
    const slightly = await upload(agent, p.id, Buffer.alloc(UPLOAD_MAX_BYTES + 10, 1));
    expect([slightly.status, slightly.json().error?.code]).toEqual([413, 'payload_too_large']);
    const far = await upload(agent, p.id, Buffer.alloc(UPLOAD_MAX_BYTES + 200_000, 1));
    expect([far.status, far.json().error?.code]).toEqual([413, 'payload_too_large']);
    // a declared Content-Length over the limit is refused before reading
    const declared = await agent.raw('POST', url, 'x', {
      'Content-Type': 'multipart/form-data; boundary=x',
      'Content-Length': String(UPLOAD_MAX_BYTES * 2),
    });
    expect(declared.status).toBe(413);
    expect(await filesOf(p.id)).toEqual([]);
  });

  it('keeps the CSRF defence on the upload routes and JSON-only everywhere else', async () => {
    const { agent } = await loginUser(fx.t);
    const p = await createPlace(agent, pizzeria);
    const img = await makeImage('jpeg');
    for (const origin of ['https://evil.test', 'null']) {
      const res = await upload(agent, p.id, img, { headers: { Origin: origin } });
      expect([res.status, res.json().error?.code], origin).toEqual([403, 'csrf']);
    }
    const noOrigin = await upload(agent, p.id, img, { headers: { Origin: '' } });
    expect(noOrigin.status).toBe(403);
    const crossSite = await upload(agent, p.id, img, { headers: { Origin: '', 'Sec-Fetch-Site': 'cross-site' } });
    expect(crossSite.status).toBe(403);
    const sameSite = await upload(agent, p.id, img, { headers: { Origin: '', 'Sec-Fetch-Site': 'same-origin' } });
    expect(sameSite.status).toBe(201);
    // multipart is refused on every other route, and the 64 KB limit still holds for JSON
    const form = new FormData();
    form.append('name', 'x');
    expect((await agent.raw('POST', '/api/places', form)).status).toBe(415);
    expect((await agent.raw('POST', `/api/places/${p.id}/photos/`, form)).status).not.toBe(201);
    const big = await agent.send('POST', '/api/places', { name: 'x'.repeat(70_000) });
    expect(big.status).toBe(413);
    expect(await filesOf(p.id)).toHaveLength(2);
  });

  it('never reads an upload without a full session', async () => {
    const half = await createUser(fx.t.db, { mustChangePassword: true });
    const partial = fx.t.agent();
    await partial.login(half.username);
    for (const [cookie, status] of [
      [null, 401],
      [partial.cookie, 403],
    ] as const) {
      let reads = 0;
      // No declared length: this is the body that would be buffered to measure it.
      const body = new ReadableStream(
        {
          pull(controller) {
            reads += 1;
            controller.close();
          },
        },
        { highWaterMark: 0 },
      );
      const res = await fx.t.app.request('/api/places/x/photos', {
        method: 'POST',
        headers: {
          Origin: new URL(fx.t.config.origin).origin,
          'Content-Type': 'multipart/form-data; boundary=x',
          ...(cookie ? { Cookie: cookie } : {}),
        },
        body,
        duplex: 'half',
      } as RequestInit);
      expect(res.status).toBe(status);
      expect(reads).toBe(0);
    }
    // A declared oversize is still told apart, from the header alone.
    const big = await fx.t.agent().raw('POST', '/api/places/x/photos', 'x', {
      'Content-Type': 'multipart/form-data; boundary=x',
      'Content-Length': String(UPLOAD_MAX_BYTES * 2),
    });
    expect(big.status).toBe(413);
  });

  it('allows at most 10 photos, also under concurrency, and leaves no orphan files', async () => {
    const { agent } = await loginUser(fx.t);
    const p = await createPlace(agent, pizzeria);
    const img = await makeImage('jpeg', { width: 200, height: 100 });
    for (let i = 0; i < PLACE_PHOTOS_MAX - 2; i++) expect((await upload(agent, p.id, img)).status).toBe(201);
    const racing = await Promise.all([1, 2, 3, 4].map(() => upload(agent, p.id, img)));
    const statuses = racing.map((r) => r.status).sort();
    expect(statuses).toEqual([201, 201, 409, 409]);
    expect(racing.find((r) => r.status === 409)!.json().error?.code).toBe('photos_limit');
    const extra = await upload(agent, p.id, img);
    expect([extra.status, extra.json().error?.code]).toEqual([409, 'photos_limit']);
    const rows = await fx.t.db.select().from(placePhotos).where(eq(placePhotos.placeId, p.id));
    expect(rows).toHaveLength(PLACE_PHOTOS_MAX);
    const files = await filesOf(p.id);
    expect(files).toHaveLength(PLACE_PHOTOS_MAX * 2);
    for (const r of rows) {
      expect(files).toContain(`${r.fileKey}.webp`);
      expect(files).toContain(`${r.fileKey}.thumb.webp`);
    }
    expect(rows.map((r) => r.sortOrder).sort((a, b) => a - b)).toEqual(
      Array.from({ length: PLACE_PHOTOS_MAX }, (_, i) => i),
    );
  });

  it('reorders photos and deletes them with their files', async () => {
    const { agent } = await loginUser(fx.t);
    const p = await createPlace(agent, pizzeria);
    const img = await makeImage('png', { width: 120, height: 80 });
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) ids.push((await upload(agent, p.id, img)).json().id as string);
    const order = [ids[2]!, ids[0]!, ids[1]!];
    const put = await agent.put<{ photos: PhotoDto[] }>(`/api/places/${p.id}/photos/order`, { ids: order });
    expect(put.status).toBe(200);
    expect(put.body.photos.map((x) => x.id)).toEqual(order);
    expect((await agent.get<PlaceDto>(`/api/places/${p.id}`)).body.photos.map((x) => x.id)).toEqual(order);
    for (const bad of [
      [ids[0]!],
      [...order, order[0]!],
      [ids[0]!, ids[1]!, '019a0000-0000-7000-8000-000000000000'],
      [],
    ]) {
      const res = await agent.put(`/api/places/${p.id}/photos/order`, { ids: bad });
      expect([res.status, res.body.error?.code]).toEqual([400, 'validation']);
    }

    const [row] = await fx.t.db.select().from(placePhotos).where(eq(placePhotos.id, order[0]!));
    expect((await agent.del(`/api/places/${p.id}/photos/${order[0]}`)).status).toBe(204);
    const files = await filesOf(p.id);
    expect(files).toHaveLength(4);
    expect(files.some((f) => f.startsWith(row!.fileKey))).toBe(false);
    expect((await agent.get(`/api/photos/${order[0]}`)).status).toBe(404);
    expect((await agent.del(`/api/places/${p.id}/photos/${order[0]}`)).status).toBe(404);
    // a photo id of another place is not deletable through this one
    const q = await createPlace(agent, pizzeria);
    expect((await agent.del(`/api/places/${q.id}/photos/${order[1]}`)).status).toBe(404);
  });

  it('serves photos privately with immutable caching and nosniff, validating the query', async () => {
    const { agent } = await loginUser(fx.t);
    const p = await createPlace(agent, pizzeria);
    const photo = (await upload(agent, p.id, await makeImage('jpeg'))).json() as unknown as PhotoDto;
    for (const url of [photo.url, photo.thumbUrl, `${photo.url}?size=full`]) {
      const res = await agent.raw('GET', url);
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe('image/webp');
      expect(res.headers.get('x-content-type-options')).toBe('nosniff');
      expect(res.headers.get('cache-control')).toBe('private, max-age=31536000, immutable');
      expect(res.headers.get('x-app-version')).toBeTruthy();
      expect(Number(res.headers.get('content-length'))).toBe(res.bytes.length);
    }
    expect((await agent.get(`${photo.url}?size=huge`)).status).toBe(400);
    expect((await agent.get('/api/photos/not-a-uuid')).status).toBe(404);
    expect((await fx.t.agent().get(photo.url)).status).toBe(401);
    // other API responses are still no-store
    expect((await agent.get('/api/places')).headers.get('cache-control')).toBe('no-store');
  });

  it('trashed places: photos still served to the owner, no uploads, edits or deletions', async () => {
    const { agent } = await loginUser(fx.t);
    const p = await createPlace(agent, pizzeria);
    const img = await makeImage('jpeg');
    const photo = (await upload(agent, p.id, img)).json() as unknown as PhotoDto;
    await agent.del(`/api/places/${p.id}`);
    expect((await agent.raw('GET', photo.url)).status).toBe(200);
    expect((await upload(agent, p.id, img)).status).toBe(404);
    expect((await agent.del(`/api/places/${p.id}/photos/${photo.id}`)).status).toBe(404);
    expect((await agent.put(`/api/places/${p.id}/photos/order`, { ids: [photo.id] })).status).toBe(404);
    // permanent deletion removes the files, restoring keeps them
    await agent.post(`/api/places/${p.id}/restore`);
    expect(await filesOf(p.id)).toHaveLength(2);
    await agent.del(`/api/places/${p.id}`);
    expect((await agent.del(`/api/places/${p.id}/permanent`)).status).toBe(204);
    expect(await filesOf(p.id)).toEqual([]);
    expect((await agent.get(photo.url)).status).toBe(404);
  });

  it('emptying the trash removes the files of every trashed place', async () => {
    const { agent } = await loginUser(fx.t);
    const a = await createPlace(agent, pizzeria);
    const b = await createPlace(agent, pizzeria);
    const keep = await createPlace(agent, pizzeria);
    const img = await makeImage('jpeg', { width: 100, height: 100 });
    for (const p of [a, b, keep]) await upload(agent, p.id, img);
    await agent.del(`/api/places/${a.id}`);
    await agent.del(`/api/places/${b.id}`);
    await agent.del('/api/places/trash');
    expect(await filesOf(a.id)).toEqual([]);
    expect(await filesOf(b.id)).toEqual([]);
    expect(await filesOf(keep.id)).toHaveLength(2);
    expect(await fx.t.db.select().from(placePhotos).where(eq(placePhotos.placeId, a.id))).toEqual([]);
  });

  it('IDOR: photos of another user are a plain 404 on every route', async () => {
    const owner = await loginUser(fx.t);
    const intruder = await loginUser(fx.t);
    const admin = await loginAdmin(fx.t);
    const p = await createPlace(owner.agent, pizzeria);
    const img = await makeImage('jpeg', { width: 100, height: 100 });
    const photo = (await upload(owner.agent, p.id, img)).json() as unknown as PhotoDto;
    const missing = '019a0000-0000-7000-8000-000000000000';
    for (const who of [intruder.agent, admin.agent]) {
      const results = [
        await who.upload(`/api/places/${p.id}/photos`, img),
        await who.put(`/api/places/${p.id}/photos/order`, { ids: [photo.id] }),
        await who.del(`/api/places/${p.id}/photos/${photo.id}`),
        await who.raw('GET', photo.url),
        await who.raw('GET', photo.thumbUrl),
      ];
      for (const r of results) {
        const body = 'json' in r ? r.json() : r.body;
        expect([r.status, body.error?.code]).toEqual([404, 'not_found']);
      }
      const fake = await who.raw('GET', `/api/photos/${missing}`);
      expect(fake.json().error?.message).toBe(
        (results[3] as { json: () => { error?: { message: string } } }).json().error?.message,
      );
    }
    expect(await filesOf(p.id)).toHaveLength(2);
    expect((await owner.agent.raw('GET', photo.url)).status).toBe(200);
    expect((await fx.t.db.select().from(places).where(eq(places.id, p.id)))[0]).toBeTruthy();
  });

  it('removePlaceFiles is safe for missing directories and refuses odd ids', async () => {
    await expect(
      removePlaceFiles({ warn() {} }, fx.uploadsDir, '019a0000-0000-7000-8000-0000000000aa'),
    ).resolves.toBeUndefined();
    await expect(removePlaceFiles({ warn() {} }, fx.uploadsDir, '../../etc')).rejects.toThrow();
  });
});
