import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CategoriesResponse, CategoryDto } from '@shared/categories';
import { auditLog, categories } from '../../src/server/db/schema';
import { slugify } from '../../src/server/categories/routes';
import { uniqueName } from './helpers/auth';
import {
  createPlace,
  listCategories,
  loginAdmin,
  loginUser,
  placeBody,
  seededMacro,
  seededSub,
  setupApi,
  type ApiFixture,
} from './helpers/api';
import { testDatabaseUrl } from './helpers/db';

describe('slugify', () => {
  it('derives a safe slug', () => {
    expect(slugify('Caffè & Co.')).toBe('caffe-co');
    expect(slugify('  Già   Pronto ')).toBe('gia-pronto');
    expect(slugify('!!!')).toBe('categoria');
    expect(slugify('a'.repeat(200)).length).toBeLessThanOrEqual(70);
  });
});

describe.skipIf(!testDatabaseUrl)('categories', { timeout: 30_000 }, () => {
  let fx: ApiFixture;
  let macro: string;
  let pizzeria: string;
  beforeAll(async () => {
    fx = await setupApi();
    macro = await seededMacro(fx.t);
    pizzeria = await seededSub(fx.t, 'pizzeria');
  }, 60_000);
  afterAll(async () => fx?.close());

  const personal = (name: string, over: Record<string, unknown> = {}) => ({
    parentId: macro,
    name,
    icon: 'Star',
    ...over,
  });

  describe('GET /api/categories', () => {
    it('needs a session and returns common + own personal categories with own place counts', async () => {
      expect((await fx.t.agent().get('/api/categories')).status).toBe(401);
      const a = await loginUser(fx.t);
      const b = await loginUser(fx.t);
      const mine = (await a.agent.post<CategoryDto>('/api/categories/personal', personal('Mia'))).body;
      await b.agent.post('/api/categories/personal', personal('Sua'));
      const p = await createPlace(a.agent, mine.id);
      await createPlace(a.agent, pizzeria);
      await createPlace(b.agent, pizzeria);
      await a.agent.del(`/api/places/${p.id}`); // trash is still counted
      const list = await listCategories(a.agent);
      const byId = new Map(list.map((c) => [c.id, c]));
      expect(byId.get(mine.id)).toMatchObject({ kind: 'personal', parentId: macro, placeCount: 1, archived: false });
      expect(byId.get(pizzeria)).toMatchObject({ kind: 'common', nameKey: 'categories.pizzeria', placeCount: 1 });
      expect(byId.get(macro)).toMatchObject({ parentId: null, kind: 'common' });
      expect(list.some((c) => c.name === 'Sua')).toBe(false);
      // sorted by sortOrder: personal after common siblings
      const subs = list.filter((c) => c.parentId === macro);
      expect(subs.map((c) => c.sortOrder)).toEqual([...subs.map((c) => c.sortOrder)].sort((x, y) => x - y));
    });
  });

  describe('personal categories', () => {
    it('create, rename, archive, delete', async () => {
      const { agent } = await loginUser(fx.t);
      const res = await agent.post<CategoryDto>('/api/categories/personal', personal('Tavola calda'));
      expect(res.status).toBe(201);
      const slug = async (id: string) =>
        (await fx.t.db.select({ s: categories.slug }).from(categories).where(eq(categories.id, id)))[0]!.s;
      expect(await slug(res.body.id)).toBe('tavola-calda');
      const dup = (await agent.post<CategoryDto>('/api/categories/personal', personal('Tavola  Calda!'))).body;
      expect(await slug(dup.id)).toBe('tavola-calda-2');
      expect(
        await slug((await agent.post<CategoryDto>('/api/categories/personal', personal('tavola calda'))).body.id),
      ).toBe('tavola-calda-3');

      const patched = await agent.patch<CategoryDto>(`/api/categories/personal/${res.body.id}`, {
        name: 'Rosticceria',
        icon: 'Cookie',
        archived: true,
      });
      expect(patched.body).toMatchObject({ name: 'Rosticceria', icon: 'Cookie', archived: true });
      expect(await slug(res.body.id)).toBe('tavola-calda'); // slug is stable
      const back = await agent.patch<CategoryDto>(`/api/categories/personal/${res.body.id}`, { archived: false });
      expect(back.body.archived).toBe(false);
      expect((await agent.del(`/api/categories/personal/${res.body.id}`)).status).toBe(204);
      expect((await agent.del(`/api/categories/personal/${res.body.id}`)).status).toBe(404);
    });

    it('requires a common, non-archived macro-category as parent', async () => {
      const { agent } = await loginUser(fx.t);
      const own = (await agent.post<CategoryDto>('/api/categories/personal', personal('Una'))).body;
      for (const parentId of [pizzeria, own.id, '019a0000-0000-7000-8000-000000000000']) {
        const res = await agent.post('/api/categories/personal', personal('X', { parentId }));
        expect([res.status, res.body.error?.fields?.parentId], parentId).toEqual([
          400,
          'categories.errors.parent_invalid',
        ]);
      }
      const admin = await loginAdmin(fx.t);
      const m = (
        await admin.agent.post<CategoryDto>('/api/admin/categories', {
          parentId: null,
          name: uniqueName('M'),
          icon: 'Star',
        })
      ).body;
      await admin.agent.patch(`/api/admin/categories/${m.id}`, { archived: true });
      expect((await agent.post('/api/categories/personal', personal('Y', { parentId: m.id }))).status).toBe(400);
    });

    it('validates the body', async () => {
      const { agent } = await loginUser(fx.t);
      for (const body of [
        personal('   '),
        personal('x'.repeat(61)),
        personal('ok', { icon: 'NotAnIcon' }),
        personal('ok', { extra: 1 }),
        { name: 'no parent', icon: 'Star' },
      ]) {
        const res = await agent.post('/api/categories/personal', body);
        expect([res.status, res.body.error?.code]).toEqual([400, 'validation']);
      }
    });

    it('refuses to delete a category used by a place, trash included', async () => {
      const { agent } = await loginUser(fx.t);
      const c = (await agent.post<CategoryDto>('/api/categories/personal', personal('Usata'))).body;
      const p = await createPlace(agent, c.id);
      await agent.del(`/api/places/${p.id}`);
      const res = await agent.del(`/api/categories/personal/${c.id}`);
      expect([res.status, res.body.error?.code]).toEqual([409, 'category_in_use']);
      await agent.del(`/api/places/${p.id}/permanent`);
      expect((await agent.del(`/api/categories/personal/${c.id}`)).status).toBe(204);
    });

    it('another users personal category is a plain 404, and common ones cannot be edited here', async () => {
      const owner = await loginUser(fx.t);
      const other = await loginUser(fx.t);
      const admin = await loginAdmin(fx.t);
      const c = (await owner.agent.post<CategoryDto>('/api/categories/personal', personal('Privata'))).body;
      for (const who of [other.agent, admin.agent]) {
        expect((await who.patch(`/api/categories/personal/${c.id}`, { name: 'Hack' })).status).toBe(404);
        expect((await who.del(`/api/categories/personal/${c.id}`)).status).toBe(404);
        expect((await who.get<CategoriesResponse>('/api/categories')).body.categories.some((x) => x.id === c.id)).toBe(
          false,
        );
      }
      // admin routes never expose personal categories
      expect((await admin.agent.patch(`/api/admin/categories/${c.id}`, { name: 'Hack' })).status).toBe(404);
      expect((await admin.agent.del(`/api/admin/categories/${c.id}`)).status).toBe(404);
      expect((await admin.agent.post(`/api/admin/categories/${c.id}/move-places`, { targetId: pizzeria })).status).toBe(
        404,
      );
      const adminList = (await admin.agent.get<CategoriesResponse>('/api/admin/categories')).body.categories;
      expect(adminList.some((x) => x.id === c.id)).toBe(false);
      expect(
        (await owner.agent.get<CategoriesResponse>('/api/categories')).body.categories.some((x) => x.id === c.id),
      ).toBe(true);
      // a common category through the personal endpoint is also 404
      expect((await owner.agent.patch(`/api/categories/personal/${pizzeria}`, { name: 'Hack' })).status).toBe(404);
      expect((await owner.agent.del(`/api/categories/personal/${pizzeria}`)).status).toBe(404);
    });
  });

  describe('admin: common categories', () => {
    it('is admin-only', async () => {
      const user = await loginUser(fx.t);
      expect((await fx.t.agent().get('/api/admin/categories')).status).toBe(401);
      for (const [m, u] of [
        ['GET', '/api/admin/categories'],
        ['POST', '/api/admin/categories'],
        ['PUT', '/api/admin/categories/order'],
        ['PATCH', `/api/admin/categories/${pizzeria}`],
        ['POST', `/api/admin/categories/${pizzeria}/move-places`],
        ['DELETE', `/api/admin/categories/${pizzeria}`],
      ] as const) {
        const res = await user.agent.send(m, u, m === 'GET' || m === 'DELETE' ? undefined : {});
        expect([res.status, res.body.error?.code], `${m} ${u}`).toEqual([403, 'auth.forbidden']);
      }
    });

    it('creates macros and subcategories (two levels max) and audits it', async () => {
      const admin = await loginAdmin(fx.t);
      const name = uniqueName('Macro');
      const m = await admin.agent.post<CategoryDto>('/api/admin/categories', {
        parentId: null,
        name,
        nameEn: ' Macro EN ',
        icon: 'Leaf',
      });
      expect(m.status).toBe(201);
      expect(m.body).toMatchObject({ parentId: null, kind: 'common', name, nameEn: 'Macro EN', nameKey: null });
      const s = await admin.agent.post<CategoryDto>('/api/admin/categories', {
        parentId: m.body.id,
        name: 'Sub uno',
        icon: 'Tree',
      });
      expect(s.status).toBe(201);
      expect(s.body.sortOrder).toBe(1);
      // third level, personal parent, unknown parent
      const own = await loginUser(fx.t);
      const pc = (await own.agent.post<CategoryDto>('/api/categories/personal', personal('P'))).body;
      for (const parentId of [s.body.id, pc.id, '019a0000-0000-7000-8000-000000000000']) {
        const res = await admin.agent.post('/api/admin/categories', { parentId, name: 'Nope', icon: 'Star' });
        expect([res.status, res.body.error?.fields?.parentId], parentId).toEqual([
          400,
          'categories.errors.parent_invalid',
        ]);
      }
      const rows = await fx.t.db
        .select()
        .from(auditLog)
        .where(and(eq(auditLog.action, 'category.created'), eq(auditLog.targetId, s.body.id)));
      expect(rows).toHaveLength(1);
      expect(rows[0]!.actorId).toBe(admin.id);
      expect(rows[0]!.metadata).toEqual({ parentId: m.body.id });
    });

    it('renaming a built-in category replaces its translated name; archive works even when in use', async () => {
      const admin = await loginAdmin(fx.t);
      const m = (
        await admin.agent.post<CategoryDto>('/api/admin/categories', {
          parentId: null,
          name: uniqueName('R'),
          icon: 'Star',
        })
      ).body;
      const s = (
        await admin.agent.post<CategoryDto>('/api/admin/categories', { parentId: m.id, name: 'Orig', icon: 'Star' })
      ).body;
      // simulate a built-in category
      await fx.t.db.update(categories).set({ nameKey: 'categories.orig', name: null }).where(eq(categories.id, s.id));
      const renamed = await admin.agent.patch<CategoryDto>(`/api/admin/categories/${s.id}`, {
        name: 'Nuovo nome',
        nameEn: 'New name',
      });
      expect(renamed.body).toMatchObject({ name: 'Nuovo nome', nameEn: 'New name', nameKey: null });

      const user = await loginUser(fx.t);
      await createPlace(user.agent, s.id);
      const arch = await admin.agent.patch<CategoryDto>(`/api/admin/categories/${s.id}`, { archived: true });
      expect(arch.body).toMatchObject({ archived: true, placeCount: 1 });
      const actions = (await fx.t.db.select().from(auditLog).where(eq(auditLog.targetId, s.id))).map((r) => r.action);
      expect(actions).toEqual(expect.arrayContaining(['category.updated', 'category.archived']));
      expect((await user.agent.post('/api/places', placeBody(s.id))).status).toBe(400);
      const un = await admin.agent.patch<CategoryDto>(`/api/admin/categories/${s.id}`, { archived: false });
      expect(un.body.archived).toBe(false);
      const noop = await admin.agent.patch<CategoryDto>(`/api/admin/categories/${s.id}`, {});
      expect(noop.status).toBe(200);
    });

    it('placeCount counts every users places; delete is refused when used or with children', async () => {
      const admin = await loginAdmin(fx.t);
      const u1 = await loginUser(fx.t);
      const u2 = await loginUser(fx.t);
      const m = (
        await admin.agent.post<CategoryDto>('/api/admin/categories', {
          parentId: null,
          name: uniqueName('D'),
          icon: 'Star',
        })
      ).body;
      const s = (
        await admin.agent.post<CategoryDto>('/api/admin/categories', { parentId: m.id, name: 'Sub', icon: 'Star' })
      ).body;
      await createPlace(u1.agent, s.id);
      const trashed = await createPlace(u2.agent, s.id);
      await u2.agent.del(`/api/places/${trashed.id}`);
      const list = (await admin.agent.get<CategoriesResponse>('/api/admin/categories')).body.categories;
      expect(list.find((c) => c.id === s.id)?.placeCount).toBe(2);
      expect(list.some((c) => c.kind === 'personal')).toBe(false);

      for (const id of [s.id, m.id]) {
        const res = await admin.agent.del(`/api/admin/categories/${id}`);
        expect([res.status, res.body.error?.code], id).toEqual([409, 'category_in_use']);
      }
      // a personal subcategory under the macro also blocks its deletion
      const empty = (
        await admin.agent.post<CategoryDto>('/api/admin/categories', {
          parentId: null,
          name: uniqueName('E'),
          icon: 'Star',
        })
      ).body;
      const pc = (
        await u1.agent.post<CategoryDto>('/api/categories/personal', personal('Figlia', { parentId: empty.id }))
      ).body;
      expect((await admin.agent.del(`/api/admin/categories/${empty.id}`)).body.error?.code).toBe('category_in_use');
      await u1.agent.del(`/api/categories/personal/${pc.id}`);
      expect((await admin.agent.del(`/api/admin/categories/${empty.id}`)).status).toBe(204);
      const deleted = await fx.t.db
        .select()
        .from(auditLog)
        .where(and(eq(auditLog.action, 'category.deleted'), eq(auditLog.targetId, empty.id)));
      expect(deleted).toHaveLength(1);
      expect((await admin.agent.del(`/api/admin/categories/${empty.id}`)).status).toBe(404);
    });

    it('moves every users places (trash included) to another common subcategory', async () => {
      const admin = await loginAdmin(fx.t);
      const u1 = await loginUser(fx.t);
      const u2 = await loginUser(fx.t);
      const m = (
        await admin.agent.post<CategoryDto>('/api/admin/categories', {
          parentId: null,
          name: uniqueName('V'),
          icon: 'Star',
        })
      ).body;
      const mk = async (name: string) =>
        (await admin.agent.post<CategoryDto>('/api/admin/categories', { parentId: m.id, name, icon: 'Star' })).body;
      const [from, to, archived] = [await mk('From'), await mk('To'), await mk('Arch')];
      await admin.agent.patch(`/api/admin/categories/${archived.id}`, { archived: true });
      const p1 = await createPlace(u1.agent, from.id);
      const p2 = await createPlace(u2.agent, from.id);
      await u2.agent.del(`/api/places/${p2.id}`);
      const before = (await u1.agent.get<{ updatedAt: string }>(`/api/places/${p1.id}`)).body.updatedAt;

      for (const [id, targetId, field] of [
        [from.id, m.id, 'targetId'], // macro target
        [from.id, from.id, 'targetId'], // same
        [from.id, archived.id, 'targetId'], // archived
        [from.id, '019a0000-0000-7000-8000-000000000000', 'targetId'],
        [m.id, to.id, 'id'], // macro source
      ] as const) {
        const res = await admin.agent.post(`/api/admin/categories/${id}/move-places`, { targetId });
        expect([res.status, Object.keys(res.body.error?.fields ?? {})[0]], `${id}->${targetId}`).toEqual([400, field]);
      }
      // A subcategory in use, but of an archived macro: nobody could pick it.
      await admin.agent.patch(`/api/admin/categories/${m.id}`, { archived: true });
      const hidden = await admin.agent.post(`/api/admin/categories/${from.id}/move-places`, { targetId: to.id });
      expect([hidden.status, Object.keys(hidden.body.error?.fields ?? {})]).toEqual([400, ['targetId']]);
      await admin.agent.patch(`/api/admin/categories/${m.id}`, { archived: false });
      const ok = await admin.agent.post<{ moved: number }>(`/api/admin/categories/${from.id}/move-places`, {
        targetId: to.id,
      });
      expect(ok.body).toEqual({ moved: 2 });
      const after = (await u1.agent.get<{ categoryId: string; updatedAt: string }>(`/api/places/${p1.id}`)).body;
      expect(after).toMatchObject({ categoryId: to.id, updatedAt: before });
      expect((await u2.agent.get<{ categoryId: string }>(`/api/places/${p2.id}`)).body.categoryId).toBe(to.id);
      expect((await admin.agent.del(`/api/admin/categories/${from.id}`)).status).toBe(204);
      const log = await fx.t.db
        .select()
        .from(auditLog)
        .where(and(eq(auditLog.action, 'category.places_moved'), eq(auditLog.targetId, from.id)));
      expect(log[0]!.metadata).toEqual({ from: from.id, to: to.id, count: 2 });
    });

    it('reorders the children of a parent, only with exactly the current ids', async () => {
      const admin = await loginAdmin(fx.t);
      const m = (
        await admin.agent.post<CategoryDto>('/api/admin/categories', {
          parentId: null,
          name: uniqueName('O'),
          icon: 'Star',
        })
      ).body;
      const ids: string[] = [];
      for (const n of ['uno', 'due', 'tre']) {
        ids.push(
          (await admin.agent.post<CategoryDto>('/api/admin/categories', { parentId: m.id, name: n, icon: 'Star' })).body
            .id,
        );
      }
      const wanted = [ids[2]!, ids[0]!, ids[1]!];
      expect((await admin.agent.put('/api/admin/categories/order', { parentId: m.id, ids: wanted })).status).toBe(204);
      const list = (await admin.agent.get<CategoriesResponse>('/api/admin/categories')).body.categories;
      expect(list.filter((c) => c.parentId === m.id).map((c) => c.id)).toEqual(wanted);
      for (const body of [
        { parentId: m.id, ids: [ids[0]!, ids[1]!] }, // missing one
        { parentId: m.id, ids: [...ids, ids[0]!] }, // duplicate
        { parentId: m.id, ids: [ids[0]!, ids[1]!, pizzeria] }, // foreign id
        { parentId: null, ids: ids }, // not macros
        { parentId: '019a0000-0000-7000-8000-000000000000', ids },
      ]) {
        const res = await admin.agent.put('/api/admin/categories/order', body);
        expect([res.status, res.body.error?.code]).toEqual([400, 'validation']);
      }
      const log = await fx.t.db
        .select()
        .from(auditLog)
        .where(and(eq(auditLog.action, 'category.reordered'), eq(auditLog.targetId, m.id)));
      expect(log[0]!.metadata).toEqual({ parentId: m.id, count: 3 });
    });
  });
});
