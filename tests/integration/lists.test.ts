/** Shared lists: who gets in, who manages, invites, the link, limits, and what happens when an owner goes. */
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CategoriesResponse, CategoryDto } from '@shared/categories';
import {
  LISTS_OWNED_MAX,
  LIST_MEMBERS_MAX,
  LIST_PLACES_MAX,
  type ListDetail,
  type ListInviteResponse,
  type ListLinkPreview,
  type ListLinkResponse,
  type ListPlaceDetail,
} from '@shared/lists';
import { categories, listInvites, listMembers, listPlaces, lists, users } from '../../src/server/db/schema';
import { runMaintenance } from '../../src/server/maintenance';
import { LIST_INVITE_ATTEMPTS, LIST_LINK_ATTEMPTS } from '../../src/server/lists/invite-routes';
import { createPlace, elevate, loginAdmin, loginUser, seededSub, setupApi, type ApiFixture } from './helpers/api';
import { createUser, DAY, uniqueName } from './helpers/auth';
import { testDatabaseUrl } from './helpers/db';
import { addOwn, createList, getIndex, getList, getPlaces, joinList, listOf, type Person } from './helpers/lists';

const NOWHERE = '01890000-0000-7000-8000-000000000000';

describe.skipIf(!testDatabaseUrl)('shared lists: people', { timeout: 60_000 }, () => {
  let fx: ApiFixture;
  let pizzeria: string;
  let macro: string;
  beforeAll(async () => {
    fx = await setupApi({ database: 'lists' });
    pizzeria = await seededSub(fx.t, 'pizzeria');
    macro = await seededSub(fx.t, 'cibo');
  }, 60_000);
  afterAll(async () => fx?.close());

  const row = (name = 'Da Gino', categoryId = pizzeria) => ({ name, categoryId });
  const membersIn = async (listId: string) =>
    (await fx.t.db.select({ id: listMembers.userId }).from(listMembers).where(eq(listMembers.listId, listId))).map(
      (m) => m.id,
    );
  const ownerOf = async (listId: string) =>
    (await fx.t.db.select({ id: lists.ownerId }).from(lists).where(eq(lists.id, listId)))[0]?.id;
  const invite = (owner: Person, listId: string, username: string) =>
    owner.agent.post<ListInviteResponse>(`/api/lists/${listId}/invites`, { username });
  const linkToken = async (owner: Person, listId: string) =>
    (await owner.agent.post<ListLinkResponse>(`/api/lists/${listId}/link`)).body.token;
  const accept = (who: Person, inviteId: string) =>
    who.agent.post(`/api/lists/invites/${inviteId}/accept`, { shareOpinions: false });
  const setStatus = (id: string, status: 'active' | 'disabled') =>
    fx.t.db.update(users).set({ status }).where(eq(users.id, id));
  /** Rows of a list, written directly: reaching a limit through the API would take too long. */
  const fill = (listId: string, userId: string, n: number) =>
    fx.t.db.insert(listPlaces).values(
      Array.from({ length: n }, (_, i) => ({
        listId,
        categoryId: pizzeria,
        name: `p${i}`,
        nameNormalized: `p${i}`,
        addedBy: userId,
        createdAt: fx.t.clock.now(),
        updatedAt: fx.t.clock.now(),
      })),
    );

  describe('who gets in', () => {
    it('answers 404 to an outsider on every route, for a real list and for none, whatever is sent', async () => {
      const { owner, members, id } = await listOf(fx.t, 1);
      const place = await createPlace(owner.agent, pizzeria);
      await addOwn(owner.agent, id, [place.id]);
      const rowId = (await getPlaces(owner.agent, id)).items[0]!.id;
      const sent = await invite(owner, id, uniqueName());
      const inviteId = sent.body.status === 'sent' ? sent.body.invite.id : '';
      const out = await loginUser(fx.t);
      const table = (list: string) =>
        [
          ['GET', `/api/lists/${list}`],
          ['PATCH', `/api/lists/${list}`],
          ['DELETE', `/api/lists/${list}`],
          ['POST', `/api/lists/${list}/seen`],
          ['PUT', `/api/lists/${list}/sharing`],
          ['POST', `/api/lists/${list}/leave`],
          ['GET', `/api/lists/${list}/places`],
          ['GET', `/api/lists/${list}/own-places`],
          ['POST', `/api/lists/${list}/places/from-own`],
          ['POST', `/api/lists/${list}/places`],
          ['GET', `/api/lists/${list}/places/${rowId}`],
          ['PUT', `/api/lists/${list}/places/${rowId}`],
          ['DELETE', `/api/lists/${list}/places/${rowId}`],
          ['POST', `/api/lists/${list}/places/${rowId}/restore`],
          ['POST', `/api/lists/${list}/places/${rowId}/save`],
          ['POST', `/api/lists/${list}/places/${rowId}/visit`],
          ['PUT', `/api/lists/${list}/places/${rowId}/link`],
          ['DELETE', `/api/lists/${list}/places/${rowId}/link`],
          ['POST', `/api/lists/${list}/invites`],
          ['DELETE', `/api/lists/${list}/invites/${inviteId}`],
          ['POST', `/api/lists/${list}/link`],
          ['DELETE', `/api/lists/${list}/link`],
          ['DELETE', `/api/lists/${list}/members/${members[0]!.id}`],
          ['GET', `/api/lists/${list}/photos/${NOWHERE}`],
          ['GET', `/api/lists/${list}/members/${owner.id}/avatar`],
        ] as const;
      for (const list of [id, NOWHERE, 'not-an-id']) {
        for (const [method, url] of table(list)) {
          const res = await out.agent.send(method, url, method === 'GET' ? undefined : { nonsense: true });
          expect([method, url, res.status, res.body.error?.code]).toEqual([method, url, 404, 'not_found']);
        }
      }
      for (const url of [`/api/lists/invites/${inviteId}/accept`, `/api/lists/invites/${inviteId}/refuse`]) {
        expect((await out.agent.post(url, { shareOpinions: true })).status).toBe(404);
      }
      expect((await getIndex(out.agent)).lists).toEqual([]);
      expect((await getList(owner.agent, id)).placeCount).toBe(1);
      expect(await membersIn(id)).toHaveLength(2);
    });

    it('needs a session', async () => {
      const anon = fx.t.agent();
      expect((await anon.get('/api/lists')).status).toBe(401);
      expect((await anon.post('/api/lists', { name: 'x', shareOpinions: false })).status).toBe(401);
    });

    it('lets only the owner rename, delete, invite, remove and manage the link', async () => {
      const { owner, members, id } = await listOf(fx.t, 2);
      const [a, b] = members as [Person, Person];
      for (const [method, url, body] of [
        ['PATCH', `/api/lists/${id}`, { name: 'Mia' }],
        ['DELETE', `/api/lists/${id}`],
        ['POST', `/api/lists/${id}/invites`, { username: 'qualcuno' }],
        ['DELETE', `/api/lists/${id}/invites/${NOWHERE}`],
        ['POST', `/api/lists/${id}/link`],
        ['DELETE', `/api/lists/${id}/link`],
        ['DELETE', `/api/lists/${id}/members/${b.id}`],
      ] as const) {
        const res = await a.agent.send(method, url, body);
        expect([url, res.status, res.body.error?.code]).toEqual([url, 403, 'auth.forbidden']);
      }
      const renamed = await owner.agent.patch<ListDetail>(`/api/lists/${id}`, { name: '  Weekend   a Bologna ' });
      expect(renamed.body).toMatchObject({ name: 'Weekend a Bologna', isOwner: true, invites: [] });
      expect(await getList(a.agent, id)).toMatchObject({ isOwner: false, invites: null, linkExpiresAt: null });
      expect((await owner.agent.del(`/api/lists/${id}/members/${owner.id}`)).status).toBe(409);
      expect((await owner.agent.del(`/api/lists/${id}/members/${NOWHERE}`)).status).toBe(404);
      expect((await owner.agent.del(`/api/lists/${id}/invites/${NOWHERE}`)).status).toBe(404);
      expect((await owner.agent.del(`/api/lists/${id}`)).status).toBe(204);
      expect((await a.agent.get(`/api/lists/${id}`)).status).toBe(404);
      expect(await membersIn(id)).toEqual([]);
    });

    it('checks the name, and shows people by display name', async () => {
      const u = await loginUser(fx.t);
      for (const name of ['', '   ', 'x'.repeat(61)]) {
        const res = await u.agent.post('/api/lists', { name, shareOpinions: false });
        expect([res.status, Object.keys(res.body.error?.fields ?? {})]).toEqual([400, ['name']]);
      }
      expect((await u.agent.post('/api/lists', { name: 'x' })).status).toBe(400);
      await u.agent.put('/api/profile', { displayName: 'Anna' });
      const list = await createList(u.agent, 'Noi', true);
      expect(list).toMatchObject({ shareOpinions: true, placeCount: 0 });
      expect(list.members).toMatchObject([{ userId: u.id, name: 'Anna', isOwner: true }]);
      expect((await u.agent.put(`/api/lists/${list.id}/sharing`, { shareOpinions: false })).status).toBe(204);
      expect((await getList(u.agent, list.id)).shareOpinions).toBe(false);
    });
  });

  describe('invites by username', () => {
    it('look the same whether the name exists, not, is disabled or said no', async () => {
      const { owner, id } = await listOf(fx.t, 0);
      const real = await loginUser(fx.t);
      const off = await createUser(fx.t.db, { status: 'disabled' });
      const ghost = uniqueName();
      const names = [real.username, ghost, off.username];
      const answers: Awaited<ReturnType<typeof invite>>[] = [];
      for (const name of names) answers.push(await invite(owner, id, name.toUpperCase()));
      const shape = (r: (typeof answers)[number]) => ({
        status: r.status,
        keys: Object.keys(r.body),
        invite: r.body.status === 'sent' ? Object.keys(r.body.invite) : null,
      });
      expect(new Set(answers.map((a) => JSON.stringify(shape(a)))).size).toBe(1);
      const pending = async () => (await getList(owner.agent, id)).invites!.map((i) => i.username);
      expect(await pending()).toEqual(names);

      const mine = (await getIndex(real.agent)).invites;
      expect(mine).toMatchObject([{ listName: 'Noi due', memberCount: 1, placeCount: 0 }]);
      expect(mine[0]!.from).toMatchObject({ userId: owner.id, name: owner.username });
      expect((await real.agent.post(`/api/lists/invites/${mine[0]!.id}/refuse`)).status).toBe(204);
      expect((await getIndex(real.agent)).invites).toEqual([]);
      expect((await accept(real, mine[0]!.id)).status).toBe(404);
      // Refused: still waiting for the owner, like the name nobody has.
      expect(await pending()).toEqual(names);
      const stored = await fx.t.db.select().from(listInvites).where(eq(listInvites.listId, id));
      expect(stored).toHaveLength(3);
      // Sent again: the same row and answer for both, and the person sees it again.
      const again = await invite(owner, id, real.username);
      const againGhost = await invite(owner, id, ghost);
      expect(shape(again)).toEqual(shape(againGhost));
      expect(await pending()).toHaveLength(3);
      expect((await getIndex(real.agent)).invites).toHaveLength(1);
    });

    it('is accepted with its own choice, says who is already in, and can be cancelled or expire', async () => {
      const { owner, id } = await listOf(fx.t, 0);
      const friend = await loginUser(fx.t);
      await invite(owner, id, friend.username);
      const [pending] = (await getIndex(friend.agent)).invites;
      expect((await friend.agent.post(`/api/lists/invites/${pending!.id}/accept`, {})).status).toBe(400);
      const joined = await friend.agent.post(`/api/lists/invites/${pending!.id}/accept`, { shareOpinions: true });
      expect(joined.body).toEqual({ listId: id });
      expect((await getList(friend.agent, id)).shareOpinions).toBe(true);
      expect((await getList(owner.agent, id)).invites).toEqual([]);
      expect((await invite(owner, id, friend.username)).body).toEqual({ status: 'already_member' });
      expect((await invite(owner, id, owner.username)).body).toEqual({ status: 'already_member' });
      expect((await invite(owner, id, 'a b')).status).toBe(400);

      const other = await loginUser(fx.t);
      const sent = (await invite(owner, id, other.username)).body;
      const sentId = sent.status === 'sent' ? sent.invite.id : '';
      expect((await owner.agent.del(`/api/lists/${id}/invites/${sentId}`)).status).toBe(204);
      expect((await accept(other, sentId)).status).toBe(404);

      await invite(owner, id, other.username);
      const [late] = (await getIndex(other.agent)).invites;
      await fx.t.db
        .update(listInvites)
        .set({ expiresAt: new Date(fx.t.clock.now().getTime() - 1) })
        .where(eq(listInvites.id, late!.id));
      expect((await getIndex(other.agent)).invites).toEqual([]);
      expect((await accept(other, late!.id)).status).toBe(404);
      expect((await getList(owner.agent, id)).invites).toEqual([]);
    });

    it('waits, with the link, while the owner’s account is off', async () => {
      const { owner, members, id } = await listOf(fx.t, 1);
      const friend = await loginUser(fx.t);
      await invite(owner, id, friend.username);
      const [pending] = (await getIndex(friend.agent)).invites;
      const token = await linkToken(owner, id);
      await setStatus(owner.id, 'disabled');
      expect((await getIndex(friend.agent)).invites).toEqual([]);
      expect((await accept(friend, pending!.id)).status).toBe(404);
      expect((await friend.agent.post('/api/lists/link/preview', { token })).status).toBe(404);
      // The list itself goes on working.
      expect((await members[0]!.agent.post(`/api/lists/${id}/places`, row())).status).toBe(201);
      await setStatus(owner.id, 'active');
      expect((await accept(friend, pending!.id)).status).toBe(200);
    });

    it('is slowed down after many names', async () => {
      const { owner, id } = await listOf(fx.t, 0);
      for (let i = 0; i < LIST_INVITE_ATTEMPTS; i++) expect((await invite(owner, id, `nessuno${i}`)).status).toBe(200);
      const res = await invite(owner, id, 'ancora');
      expect([res.status, res.body]).toMatchObject([429, { error: { code: 'rate_limited' } }]);
      expect(res.headers.get('retry-after')).toBe('600');
    });
  });

  describe('invite link', () => {
    it('is the same while valid, then works for many until disabled or expired, with one error', async () => {
      const { owner, id } = await listOf(fx.t, 0);
      const first = (await owner.agent.post<ListLinkResponse>(`/api/lists/${id}/link`)).body;
      expect((await owner.agent.post<ListLinkResponse>(`/api/lists/${id}/link`)).body).toEqual(first);
      expect(new Date(first.expiresAt).getTime() - fx.t.clock.now().getTime()).toBe(7 * DAY);
      expect((await getList(owner.agent, id)).linkExpiresAt).toBe(first.expiresAt);
      // Only its hash and an encrypted copy are kept.
      const [stored] = await fx.t.db.select().from(lists).where(eq(lists.id, id));
      expect(stored!.inviteHash).not.toContain(first.token);
      expect(stored!.inviteBox!.includes(Buffer.from(first.token))).toBe(false);

      const a = await loginUser(fx.t);
      const preview = async (who: Person, token = first.token) =>
        who.agent.post<ListLinkPreview>('/api/lists/link/preview', { token });
      expect((await preview(a)).body).toMatchObject({ name: 'Noi due', memberCount: 1, listId: null });
      const join = (who: Person, token = first.token) =>
        who.agent.post('/api/lists/link/join', { token, shareOpinions: true });
      expect((await join(a)).body).toEqual({ listId: id });
      // Used again by the same person: nothing changes. By another: it still works.
      await a.agent.put(`/api/lists/${id}/sharing`, { shareOpinions: false });
      expect((await join(a)).status).toBe(200);
      expect((await getList(a.agent, id)).shareOpinions).toBe(false);
      expect((await preview(a)).body.listId).toBe(id);
      const b = await loginUser(fx.t);
      expect((await join(b)).status).toBe(200);

      const c = await loginUser(fx.t);
      const answers: { status: number; body: unknown }[] = [await join(c, 'mai-esistito')];
      await fx.t.db
        .update(lists)
        .set({ inviteExpiresAt: new Date(fx.t.clock.now().getTime() - 1) })
        .where(eq(lists.id, id));
      expect((await getList(owner.agent, id)).linkExpiresAt).toBeNull();
      answers.push(await join(c), await preview(c));
      const fresh = await linkToken(owner, id);
      expect(fresh).not.toBe(first.token);
      expect((await owner.agent.del(`/api/lists/${id}/link`)).status).toBe(204);
      answers.push(await join(c, fresh));
      for (const res of answers) {
        expect(res).toMatchObject({ status: 404, body: { error: { code: 'list_link_invalid' } } });
      }
      expect(await membersIn(id)).toHaveLength(3);
    });

    it('does not let a removed person back, and takes their pending invite', async () => {
      const { owner, members, id } = await listOf(fx.t, 1);
      const gone = members[0]!;
      const token = await linkToken(owner, id);
      expect((await owner.agent.del(`/api/lists/${id}/members/${gone.id}`)).status).toBe(204);
      expect((await gone.agent.get(`/api/lists/${id}`)).status).toBe(404);
      const res = await gone.agent.post('/api/lists/link/join', { token, shareOpinions: false });
      expect([res.status, res.body.error?.code]).toEqual([404, 'list_link_invalid']);
      expect((await getIndex(gone.agent)).invites).toEqual([]);
    });

    it('makes a new link when the old one cannot be read any more, and slows down attempts', async () => {
      const { owner, id } = await listOf(fx.t, 0);
      const first = await linkToken(owner, id);
      await fx.t.db
        .update(lists)
        .set({ inviteBox: Buffer.alloc(40) })
        .where(eq(lists.id, id));
      expect(await linkToken(owner, id)).not.toBe(first);
      const guesser = await loginUser(fx.t);
      for (let i = 0; i < LIST_LINK_ATTEMPTS; i++) {
        expect((await guesser.agent.post('/api/lists/link/preview', { token: `t${i}` })).status).toBe(404);
      }
      const res = await guesser.agent.post('/api/lists/link/join', { token: 'x', shareOpinions: false });
      expect(res.status).toBe(429);
    });
  });

  describe('limits', () => {
    it(`stops at ${LISTS_OWNED_MAX} lists owned, two requests at once included`, async () => {
      const u = await loginUser(fx.t);
      const t = fx.t.clock.now();
      const made = await fx.t.db
        .insert(lists)
        .values(
          Array.from({ length: LISTS_OWNED_MAX - 1 }, () => ({
            name: 'x',
            ownerId: u.id,
            createdAt: t,
            updatedAt: t,
          })),
        )
        .returning({ id: lists.id });
      await fx.t.db
        .insert(listMembers)
        .values(made.map((l) => ({ listId: l.id, userId: u.id, lastSeenAt: t, joinedAt: t })));
      const create = () => u.agent.post('/api/lists', { name: 'ultima', shareOpinions: false });
      const both = await Promise.all([create(), create()]);
      expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(both.find((r) => r.status === 409)!.body.error?.code).toBe('list_limit');
    });

    it(`stops at ${LIST_MEMBERS_MAX} people, two joining at once included`, async () => {
      const { owner, id } = await listOf(fx.t, 0);
      const t = fx.t.clock.now();
      for (let i = 0; i < LIST_MEMBERS_MAX - 2; i++) {
        const u = await createUser(fx.t.db);
        await fx.t.db.insert(listMembers).values({ listId: id, userId: u.id, lastSeenAt: t, joinedAt: t });
      }
      const token = await linkToken(owner, id);
      const [a, b] = [await loginUser(fx.t), await loginUser(fx.t)];
      const both = await Promise.all(
        [a, b].map((p) => p.agent.post('/api/lists/link/join', { token, shareOpinions: false })),
      );
      expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(both.find((r) => r.status === 409)!.body.error?.code).toBe('list_full');
      expect(await membersIn(id)).toHaveLength(LIST_MEMBERS_MAX);
    });

    it(`stops at ${LIST_PLACES_MAX} places: added, from own, restored`, async () => {
      const { owner, members, id } = await listOf(fx.t, 1);
      const other = members[0]!;
      await fill(id, owner.id, LIST_PLACES_MAX - 1);
      const add = (who: Person, name: string) => who.agent.post<ListPlaceDetail>(`/api/lists/${id}/places`, row(name));
      const both = await Promise.all([add(owner, 'Uno'), add(other, 'Due')]);
      expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
      const last = both.find((r) => r.status === 201)!.body;

      const own = await createPlace(owner.agent, pizzeria, { name: 'Tre' });
      const fromOwn = await owner.agent.post(`/api/lists/${id}/places/from-own`, { placeIds: [own.id] });
      expect([fromOwn.status, fromOwn.body.error?.code]).toEqual([409, 'list_places_limit']);

      // A removed place makes room, and cannot come back once the room is taken.
      expect((await owner.agent.del(`/api/lists/${id}/places/${last.id}`)).status).toBe(204);
      expect((await add(owner, 'Quattro')).status).toBe(201);
      const back = await owner.agent.post(`/api/lists/${id}/places/${last.id}/restore`);
      expect([back.status, back.body.error?.code]).toEqual([409, 'list_places_limit']);
    });
  });

  describe('when the owner goes', () => {
    const askOwnDeletion = async (p: Person) => {
      await elevate(p.agent, p.password);
      expect((await p.agent.post('/api/profile/delete-account', { username: p.username })).status).toBe(200);
    };

    it('hands the list to the longest-standing active member on leaving', async () => {
      const { owner, members, id } = await listOf(fx.t, 3);
      const [a, b, c] = members as [Person, Person, Person];
      await setStatus(a.id, 'disabled');
      expect((await owner.agent.post(`/api/lists/${id}/leave`)).status).toBe(204);
      expect(await ownerOf(id)).toBe(b.id);
      expect((await owner.agent.get(`/api/lists/${id}`)).status).toBe(404);
      // Nobody active left: the longest-standing one. Then alone: the list goes.
      await setStatus(c.id, 'disabled');
      expect((await b.agent.post(`/api/lists/${id}/leave`)).status).toBe(204);
      expect(await ownerOf(id)).toBe(a.id);
      await setStatus(c.id, 'active');
      expect((await c.agent.post(`/api/lists/${id}/leave`)).status).toBe(204);
      expect(await ownerOf(id)).toBe(a.id);
      const solo = await listOf(fx.t, 0);
      expect((await solo.owner.agent.post(`/api/lists/${solo.id}/leave`)).status).toBe(204);
      expect(await ownerOf(solo.id)).toBeUndefined();
    });

    it('keeps the places when a member leaves', async () => {
      const { owner, members, id } = await listOf(fx.t, 1);
      await members[0]!.agent.post(`/api/lists/${id}/places`, row());
      expect((await members[0]!.agent.post(`/api/lists/${id}/leave`)).status).toBe(204);
      expect(await ownerOf(id)).toBe(owner.id);
      expect((await getPlaces(owner.agent, id)).items).toMatchObject([
        { name: 'Da Gino', addedBy: { userId: members[0]!.id, name: members[0]!.username } },
      ]);
    });

    it('passes it on when the deletion is asked, by the user or by an admin, and keeps a list with nobody else', async () => {
      const { owner, members, id } = await listOf(fx.t, 1);
      const solo = await createList(owner.agent, 'Solo mia');
      await askOwnDeletion(owner);
      expect(await ownerOf(id)).toBe(members[0]!.id);
      expect(await ownerOf(solo.id)).toBe(owner.id);
      // Cancelled: still a member, no longer the owner.
      const admin = await loginAdmin(fx.t);
      await elevate(admin.agent, admin.password, admin.secret);
      expect((await admin.agent.post(`/api/admin/users/${owner.id}/cancel-deletion`)).status).toBe(200);
      expect(await membersIn(id)).toContain(owner.id);
      expect(await ownerOf(id)).toBe(members[0]!.id);
      expect((await admin.agent.post(`/api/admin/users/${members[0]!.id}/delete`)).status).toBe(200);
      expect(await ownerOf(id)).toBe(owner.id);
    });

    it('two members leaving for good at once never pass it to each other', async () => {
      const { owner, members, id } = await listOf(fx.t, 2);
      const admin = await loginAdmin(fx.t);
      await elevate(admin.agent, admin.password, admin.secret);
      await Promise.all([owner, members[0]!].map((p) => admin.agent.post(`/api/admin/users/${p.id}/delete`)));
      expect(await ownerOf(id)).toBe(members[1]!.id);
    });

    it('the purge passes on what is still theirs, and deletes what was only theirs', async () => {
      const { owner, members, id } = await listOf(fx.t, 1);
      const solo = await createList(owner.agent, 'Solo mia');
      await members[0]!.agent.post(`/api/lists/${id}/places`, row());
      await owner.agent.post(`/api/lists/${id}/places`, row('Da Ada'));
      // Scheduled behind the back of the hand-over, as a safety net would find it.
      const past = new Date(fx.t.clock.now().getTime() - DAY);
      await fx.t.db
        .update(users)
        .set({ status: 'pending_deletion', deletionRequestedAt: past, purgeAfter: past })
        .where(eq(users.id, owner.id));
      await runMaintenance(fx.t.db, fx.t.clock.now(), fx.uploadsDir);
      expect(await fx.t.db.select().from(users).where(eq(users.id, owner.id))).toEqual([]);
      expect(await ownerOf(id)).toBe(members[0]!.id);
      expect(await ownerOf(solo.id)).toBeUndefined();
      const places = (await getPlaces(members[0]!.agent, id)).items;
      expect(places.map((p) => p.addedBy?.userId ?? null).sort()).toEqual([members[0]!.id, null].sort());
    });
  });

  describe('the rest of the app', () => {
    it('keeps a category used by a list, counts it for the admin, and moves it', async () => {
      const { owner, id } = await listOf(fx.t, 0);
      const admin = await loginAdmin(fx.t);
      const make = async (parentId: string | null) =>
        (
          await admin.agent.post<CategoryDto>('/api/admin/categories', {
            parentId,
            name: uniqueName('cat'),
            icon: 'Star',
          })
        ).body.id;
      const lonely = await make(null);
      const sub = await make(macro);
      const inSub = (await owner.agent.post<ListPlaceDetail>(`/api/lists/${id}/places`, row('A', sub))).body;
      await owner.agent.post(`/api/lists/${id}/places`, row('B', lonely));
      const counts = async () => {
        const all = (await admin.agent.get<CategoriesResponse>('/api/admin/categories')).body.categories;
        return [lonely, sub].map((x) => all.find((c) => c.id === x)?.placeCount);
      };
      expect(await counts()).toEqual([1, 1]);
      // The user's own count is of their own places only.
      const own = (await owner.agent.get<CategoriesResponse>('/api/categories')).body.categories;
      expect(own.find((c) => c.id === sub)?.placeCount).toBe(0);
      for (const category of [lonely, sub]) {
        const res = await admin.agent.del(`/api/admin/categories/${category}`);
        expect([res.status, res.body.error?.code]).toEqual([409, 'category_in_use']);
      }
      for (const category of [lonely, sub]) {
        const moved = await admin.agent.post(`/api/admin/categories/${category}/move-places`, { targetId: pizzeria });
        expect(moved.body).toEqual({ moved: 1 });
        expect((await admin.agent.del(`/api/admin/categories/${category}`)).status).toBe(204);
      }
      const after = (await getPlaces(owner.agent, id)).items;
      expect(after.map((p) => p.categoryId)).toEqual([pizzeria, pizzeria]);
      expect(after.find((p) => p.id === inSub.id)?.updatedAt).toBe(inSub.updatedAt);
    });

    it('exports my lists with their common data, never the others’ opinions or usernames', async () => {
      const { owner, members, id } = await listOf(fx.t, 1, { othersShare: true });
      const other = members[0]!;
      await other.agent.put('/api/profile', { displayName: 'Bruno' });
      const theirs = await createPlace(other.agent, pizzeria, {
        name: 'Da Ada',
        status: 'visited',
        rating: 2,
        review: 'RECENSIONE-ALTRUI',
        spent: 33.33,
      });
      await addOwn(other.agent, id, [theirs.id]);
      const mine = await createPlace(owner.agent, pizzeria, { name: 'Mio' });
      await addOwn(owner.agent, id, [mine.id]);
      const res = await owner.agent.get<{ lists: unknown[] }>('/api/profile/export');
      expect(res.body.lists).toMatchObject([
        {
          name: 'Noi due',
          owner: true,
          shareOpinions: false,
          members: ['Bruno'],
          places: [
            { name: 'Da Ada', categoryName: 'Pizzeria', addedByMe: false, addedBy: 'Bruno', myPlaceId: null },
            { name: 'Mio', addedByMe: true, myPlaceId: mine.id },
          ],
        },
      ]);
      const text = JSON.stringify(res.body.lists);
      for (const secret of ['RECENSIONE-ALTRUI', '33.33', other.username, theirs.id])
        expect(text).not.toContain(secret);
    });

    it('cleans up expired invites and links, and places removed a day ago', async () => {
      const { owner, id } = await listOf(fx.t, 0);
      const made = (await owner.agent.post<ListPlaceDetail>(`/api/lists/${id}/places`, row())).body;
      await owner.agent.del(`/api/lists/${id}/places/${made.id}`);
      await invite(owner, id, uniqueName());
      await linkToken(owner, id);
      const state = async () => ({
        places: (await fx.t.db.select().from(listPlaces).where(eq(listPlaces.listId, id))).length,
        invites: (await fx.t.db.select().from(listInvites).where(eq(listInvites.listId, id))).length,
        links: (
          await fx.t.db
            .select()
            .from(lists)
            .where(and(eq(lists.id, id), sql`${lists.inviteHash} IS NOT NULL`))
        ).length,
      });
      const at = (days: number) => new Date(fx.t.clock.now().getTime() + days * DAY);
      await runMaintenance(fx.t.db, at(0), fx.uploadsDir);
      expect(await state()).toEqual({ places: 1, invites: 1, links: 1 });
      await runMaintenance(fx.t.db, at(2), fx.uploadsDir);
      expect(await state()).toEqual({ places: 0, invites: 1, links: 1 });
      expect((await runMaintenance(fx.t.db, at(31), fx.uploadsDir)).lists).toBeGreaterThanOrEqual(2);
      expect(await state()).toEqual({ places: 0, invites: 0, links: 0 });
      expect(await fx.t.db.select().from(categories).where(eq(categories.id, pizzeria))).toHaveLength(1);
    });

    it('lists every list with faces, counts and news', async () => {
      const a = await loginUser(fx.t);
      const b = await loginUser(fx.t);
      const second = await createList(a.agent, 'Zeta');
      const first = await createList(a.agent, 'Alfa');
      fx.t.clock.advance(1000);
      await joinList(a.agent, first.id, b.agent);
      fx.t.clock.advance(1000);
      await b.agent.post(`/api/lists/${first.id}/places`, row());
      const index = await getIndex(a.agent);
      expect(index.lists.map((l) => l.id)).toEqual([first.id, second.id]);
      expect(index.lists[0]).toMatchObject({ isOwner: true, placeCount: 1, triedCount: 0, newCount: 1 });
      expect(index.lists[0]!.members.map((m) => m.userId)).toEqual([a.id, b.id]);
      expect((await getIndex(b.agent)).lists[0]).toMatchObject({ isOwner: false, newCount: 0 });
      expect((await getPlaces(a.agent, first.id)).items[0]!.isNew).toBe(true);
      // Reading the places changes nothing: only "seen" does.
      expect((await getIndex(a.agent)).lists[0]!.newCount).toBe(1);
      expect((await a.agent.post(`/api/lists/${first.id}/seen`)).status).toBe(204);
      expect((await getIndex(a.agent)).lists[0]!.newCount).toBe(0);
      expect((await getPlaces(a.agent, first.id)).items[0]!.isNew).toBe(false);
    });
  });
});
