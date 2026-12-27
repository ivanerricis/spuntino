import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { and, eq } from 'drizzle-orm';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Me } from '@shared/auth';
import type { ProfileDto } from '@shared/profile';
import { auditLog, categories } from '../../src/server/db/schema';
import { createPlace, loginUser, makeImage, seededMacro, seededSub, setupApi, type ApiFixture } from './helpers/api';
import { getUser } from './helpers/auth';
import { testDatabaseUrl } from './helpers/db';

describe.skipIf(!testDatabaseUrl)('profile', { timeout: 30_000 }, () => {
  let fx: ApiFixture;
  beforeAll(async () => {
    fx = await setupApi();
  }, 60_000);
  afterAll(async () => fx?.close());

  const avatarFiles = async (userId: string) =>
    readdir(path.join(fx.uploadsDir, 'avatars', userId)).catch(() => [] as string[]);

  it('requires a session', async () => {
    const a = fx.t.agent();
    for (const [m, u] of [
      ['GET', '/api/profile'],
      ['PUT', '/api/profile'],
      ['PUT', '/api/profile/preferences'],
      ['PUT', '/api/profile/avatar'],
      ['GET', '/api/profile/avatar/photo'],
      ['DELETE', '/api/profile/avatar/photo'],
      ['GET', '/api/profile/rating-image'],
      ['DELETE', '/api/profile/rating-image'],
    ] as const) {
      expect((await a.send(m, u, m === 'PUT' ? {} : undefined)).status, `${m} ${u}`).toBe(401);
    }
  });

  it('reads defaults, updates partially, clears with null or empty, and reflects it in /me', async () => {
    const { agent, username } = await loginUser(fx.t);
    const first = await agent.get<ProfileDto>('/api/profile');
    expect(first.body).toMatchObject({
      username,
      role: 'user',
      displayName: null,
      firstName: null,
      lastName: null,
      homeCity: null,
      avatar: { kind: 'initials', illustration: null, photoUrl: null },
      stats: { places: 0, toVisit: 0, visited: 0, personalCategories: 0 },
    });
    expect(Date.parse(first.body.createdAt)).not.toBeNaN();

    const put = await agent.put<ProfileDto>('/api/profile', {
      displayName: '  Gigi   Bianchi ',
      firstName: 'Luigi',
      homeCity: 'Padova',
    });
    expect(put.body).toMatchObject({
      displayName: 'Gigi Bianchi',
      firstName: 'Luigi',
      lastName: null,
      homeCity: 'Padova',
    });
    // missing keys keep their value; null and '' clear
    const second = await agent.put<ProfileDto>('/api/profile', { lastName: 'Bianchi', firstName: '', homeCity: null });
    expect(second.body).toMatchObject({
      displayName: 'Gigi Bianchi',
      firstName: null,
      lastName: 'Bianchi',
      homeCity: null,
    });
    const me = (await agent.get<Me>('/api/auth/me')).body;
    expect(me.displayName).toBe('Gigi Bianchi');
    expect(me.avatar.kind).toBe('initials');
    expect((await agent.put<ProfileDto>('/api/profile', {})).body.displayName).toBe('Gigi Bianchi');
  });

  it('validates the profile body', async () => {
    const { agent } = await loginUser(fx.t);
    for (const body of [
      { displayName: 'x'.repeat(41) },
      { firstName: 'x'.repeat(61) },
      { homeCity: 'x'.repeat(101) },
      { role: 'admin' },
    ]) {
      const res = await agent.put('/api/profile', body);
      expect([res.status, res.body.error?.code], JSON.stringify(body)).toEqual([400, 'validation']);
    }
    expect((await agent.put('/api/profile', { displayName: 'x'.repeat(40) })).status).toBe(200);
  });

  it('keeps the preferences of the account next to its language, and gives them back in /me and in the export', async () => {
    const { agent } = await loginUser(fx.t);
    expect((await agent.get<Me>('/api/auth/me')).body.preferences).toBeNull();
    await agent.put('/api/auth/locale', { locale: 'en' });
    expect((await agent.get<Me>('/api/auth/me')).body.preferences).toBeNull();
    const first = { theme: 'nero', cardFields: ['photo', 'city'] };
    expect((await agent.put('/api/profile/preferences', first)).status).toBe(204);
    expect((await agent.get<Me>('/api/auth/me')).body).toMatchObject({ locale: 'en', preferences: first });
    // The whole set each time: what is no longer sent is gone.
    await agent.put('/api/profile/preferences', { theme: 'rosa' });
    expect((await agent.get<Me>('/api/auth/me')).body.preferences).toEqual({ theme: 'rosa' });
    const other = await loginUser(fx.t);
    expect((await other.agent.get<Me>('/api/auth/me')).body.preferences).toBeNull();
  });

  it('refuses preferences that are not small and flat', async () => {
    const { agent } = await loginUser(fx.t);
    for (const body of [
      { theme: 'x'.repeat(65) },
      { theme: 3 },
      { theme: { deep: 'x' } },
      { 'not-a-name': 'x' },
      { cardFields: Array.from({ length: 17 }, () => 'x') },
      Object.fromEntries(
        Array.from({ length: 41 }, (_, i) => [`k${'abcdefghij'[i % 10]}${'abcdefghij'[Math.floor(i / 10)]}`, 'x']),
      ),
    ]) {
      expect((await agent.put('/api/profile/preferences', body)).status, JSON.stringify(body).slice(0, 60)).toBe(400);
    }
    expect((await agent.get<Me>('/api/auth/me')).body.preferences).toBeNull();
  });

  it('audits profile updates with the changed keys only, never the values', async () => {
    const { agent, id } = await loginUser(fx.t);
    await agent.put('/api/profile', { displayName: 'Segretissimo', homeCity: 'Atlantide' });
    await agent.put('/api/profile', {}); // nothing changed: nothing logged
    const rows = await fx.t.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.actorId, id), eq(auditLog.action, 'profile.updated')));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.metadata).toEqual({ keys: ['displayName', 'homeCity'] });
    expect(JSON.stringify(rows[0])).not.toContain('Segretissimo');
  });

  it('counts stats: active places, to visit, visited and non-archived personal categories', async () => {
    const { agent } = await loginUser(fx.t);
    const sub = await seededSub(fx.t, 'pizzeria');
    const macro = await seededMacro(fx.t);
    await createPlace(agent, sub);
    await createPlace(agent, sub, { status: 'visited', rating: 4 });
    const trashed = await createPlace(agent, sub);
    await agent.del(`/api/places/${trashed.id}`);
    const c1 = (
      await agent.post<{ id: string }>('/api/categories/personal', { parentId: macro, name: 'Uno', icon: 'Star' })
    ).body;
    await agent.post('/api/categories/personal', { parentId: macro, name: 'Due', icon: 'Star' });
    await agent.patch(`/api/categories/personal/${c1.id}`, { archived: true });
    const stats = (await agent.get<ProfileDto>('/api/profile')).body.stats;
    expect(stats).toEqual({ places: 2, toVisit: 1, visited: 1, personalCategories: 1 });
    expect(await fx.t.db.select().from(categories).where(eq(categories.id, c1.id))).toHaveLength(1);
  });

  it('chooses an illustration and goes back to initials', async () => {
    const { agent } = await loginUser(fx.t);
    const il = await agent.put<ProfileDto>('/api/profile/avatar', { kind: 'illustration', key: 'pizza' });
    expect(il.body.avatar).toEqual({ kind: 'illustration', illustration: 'pizza', photoUrl: null });
    expect((await agent.get<Me>('/api/auth/me')).body.avatar.illustration).toBe('pizza');
    for (const body of [
      { kind: 'illustration', key: 'lasagna' },
      { kind: 'illustration' },
      { kind: 'photo' },
      { kind: 'initials', key: 'x' },
    ]) {
      expect((await agent.put('/api/profile/avatar', body)).status, JSON.stringify(body)).toBe(400);
    }
    const back = await agent.put<ProfileDto>('/api/profile/avatar', { kind: 'initials' });
    expect(back.body.avatar).toEqual({ kind: 'initials', illustration: null, photoUrl: null });
  });

  it('uploads a square 512x512 photo, replaces it, and removes the files when no longer used', async () => {
    const { agent, id } = await loginUser(fx.t);
    const img = await makeImage('jpeg', { width: 1200, height: 600, exif: true, orientation: 6 });
    const up = await agent.upload('/api/profile/avatar/photo', img);
    expect(up.status).toBe(200);
    const profile = up.json() as unknown as ProfileDto;
    expect(profile.avatar.kind).toBe('photo');
    expect(profile.avatar.photoUrl).toMatch(/^\/api\/profile\/avatar\/photo\?v=[0-9a-f]{32}$/);
    const row = await getUser(fx.t.db, id);
    expect([row.avatarKind, row.avatarKey]).toEqual(['photo', profile.avatar.photoUrl!.split('=')[1]]);
    const files = await avatarFiles(id);
    expect(files).toEqual([`${row.avatarKey}.webp`]);

    const photo = await agent.raw('GET', profile.avatar.photoUrl!);
    expect(photo.status).toBe(200);
    expect(photo.headers.get('content-type')).toBe('image/webp');
    expect(photo.headers.get('x-content-type-options')).toBe('nosniff');
    expect(photo.headers.get('cache-control')).toBe('private, max-age=31536000, immutable');
    const meta = await sharp(photo.bytes).metadata();
    expect([meta.format, meta.width, meta.height, meta.exif]).toEqual(['webp', 512, 512, undefined]);
    expect((await agent.get<Me>('/api/auth/me')).body.avatar.photoUrl).toBe(profile.avatar.photoUrl);

    // a new photo replaces the file and the key changes (cache busting)
    const second = (
      await agent.upload('/api/profile/avatar/photo', await makeImage('png', { width: 80, height: 40 }))
    ).json() as unknown as ProfileDto;
    expect(second.avatar.photoUrl).not.toBe(profile.avatar.photoUrl);
    const afterSecond = await avatarFiles(id);
    expect(afterSecond).toHaveLength(1);
    expect(afterSecond[0]).not.toBe(files[0]);
    const small = await sharp((await agent.raw('GET', '/api/profile/avatar/photo')).bytes).metadata();
    expect([small.width, small.height]).toEqual([512, 512]); // small inputs are cropped and scaled to a square

    // switching to an illustration deletes the photo
    expect((await agent.put('/api/profile/avatar', { kind: 'illustration', key: 'gelato' })).status).toBe(200);
    expect(await avatarFiles(id)).toEqual([]);
    expect((await agent.raw('GET', '/api/profile/avatar/photo')).status).toBe(404);

    // DELETE goes back to initials and removes the file; repeating it is harmless
    await agent.upload('/api/profile/avatar/photo', img);
    expect(await avatarFiles(id)).toHaveLength(1);
    const del = await agent.del<ProfileDto>('/api/profile/avatar/photo');
    expect(del.body.avatar.kind).toBe('initials');
    expect(await avatarFiles(id)).toEqual([]);
    expect((await agent.del('/api/profile/avatar/photo')).status).toBe(200);
    expect((await getUser(fx.t.db, id)).avatarKey).toBeNull();
  });

  it('stores a rating image: whole inside a transparent 128x128 square, replaced and deleted', async () => {
    const { agent, id } = await loginUser(fx.t);
    expect((await agent.get<ProfileDto>('/api/profile')).body.ratingImage).toBeNull();
    expect((await agent.raw('GET', '/api/profile/rating-image')).status).toBe(404);

    const up = await agent.upload(
      '/api/profile/rating-image',
      await makeImage('jpeg', { width: 400, height: 200, exif: true }),
    );
    expect(up.status, JSON.stringify(up.json())).toBe(200);
    const key = (up.json() as unknown as ProfileDto).ratingImage;
    expect(key).toMatch(/^[0-9a-f]{32}$/);
    expect(await avatarFiles(id)).toEqual([`rating-${key}.webp`]);

    const img = await agent.raw('GET', `/api/profile/rating-image?v=${key}`);
    expect(img.status).toBe(200);
    expect(img.headers.get('content-type')).toBe('image/webp');
    const meta = await sharp(img.bytes).metadata();
    // "contain", not "cover": the whole picture stays visible, padded with transparency.
    expect([meta.format, meta.width, meta.height, meta.hasAlpha, meta.exif]).toEqual([
      'webp',
      128,
      128,
      true,
      undefined,
    ]);

    // The avatar is independent: changing it leaves the rating image alone.
    expect((await agent.put('/api/profile/avatar', { kind: 'illustration', key: 'gelato' })).status).toBe(200);
    expect(await avatarFiles(id)).toEqual([`rating-${key}.webp`]);

    const second = (
      await agent.upload('/api/profile/rating-image', await makeImage('png'))
    ).json() as unknown as ProfileDto;
    expect(second.ratingImage).not.toBe(key);
    expect(await avatarFiles(id)).toEqual([`rating-${second.ratingImage}.webp`]);

    const del = await agent.del<ProfileDto>('/api/profile/rating-image');
    expect(del.body.ratingImage).toBeNull();
    expect(await avatarFiles(id)).toEqual([]);
    expect((await agent.del('/api/profile/rating-image')).status).toBe(200);
    const bad = await agent.upload('/api/profile/rating-image', Buffer.from('nope'), { filename: 'a.png' });
    expect(bad.status).toBe(415);
  });

  it('rejects bad avatar uploads and cross-site uploads', async () => {
    const { agent, id } = await loginUser(fx.t);
    const text = await agent.upload('/api/profile/avatar/photo', Buffer.from('not an image'), { filename: 'a.jpg' });
    expect([text.status, text.json().error?.code]).toEqual([415, 'unsupported_media_type']);
    const big = await agent.upload('/api/profile/avatar/photo', Buffer.alloc(11 * 1024 * 1024, 1));
    expect([big.status, big.json().error?.code]).toEqual([413, 'payload_too_large']);
    const evil = await agent.upload('/api/profile/avatar/photo', await makeImage('jpeg'), {
      headers: { Origin: 'https://evil.test' },
    });
    expect([evil.status, evil.json().error?.code]).toEqual([403, 'csrf']);
    expect((await agent.send('POST', '/api/profile/avatar/photo', {})).status).toBe(415);
    expect(await avatarFiles(id)).toEqual([]);
    expect((await getUser(fx.t.db, id)).avatarKind).toBe('initials');
  });

  it('one user can never read another users avatar photo', async () => {
    const a = await loginUser(fx.t);
    const b = await loginUser(fx.t);
    await a.agent.upload('/api/profile/avatar/photo', await makeImage('jpeg', { width: 100, height: 100 }));
    expect((await a.agent.raw('GET', '/api/profile/avatar/photo')).status).toBe(200);
    expect((await b.agent.raw('GET', '/api/profile/avatar/photo')).status).toBe(404);
    expect((await b.agent.get<ProfileDto>('/api/profile')).body.avatar.kind).toBe('initials');
  });
});
