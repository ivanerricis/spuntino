import type { ListCreateInput, ListDetail, ListPlaceDetail, ListPlacesResponse, ListsResponse } from '@shared/lists';
import { loginUser } from './api';
import type { Agent, TestApp } from './auth';

export type Person = Awaited<ReturnType<typeof loginUser>>;

export async function createList(agent: Agent, name = 'Noi due', shareOpinions = false) {
  const res = await agent.post<ListDetail>('/api/lists', { name, shareOpinions } satisfies ListCreateInput);
  if (res.status !== 201) throw new Error(`create list failed: ${JSON.stringify(res.body)}`);
  return res.body;
}

/** Puts a person in the list through the invite link, the shortest way in. */
export async function joinList(owner: Agent, listId: string, who: Agent, shareOpinions = false) {
  const link = await owner.post<{ token: string }>(`/api/lists/${listId}/link`);
  const res = await who.post('/api/lists/link/join', { token: link.body.token, shareOpinions });
  if (res.status !== 200) throw new Error(`join failed: ${JSON.stringify(res.body)}`);
}

/** A list of one person with others already in it. */
export async function listOf(t: TestApp, others = 1, o: { ownerShares?: boolean; othersShare?: boolean } = {}) {
  const owner = await loginUser(t);
  const list = await createList(owner.agent, 'Noi due', o.ownerShares ?? false);
  const members: Person[] = [];
  for (let i = 0; i < others; i++) {
    const member = await loginUser(t);
    // A step later each, so that who is longest in the list is never a tie.
    t.clock.advance(1000);
    await joinList(owner.agent, list.id, member.agent, o.othersShare ?? false);
    members.push(member);
  }
  return { owner, members, id: list.id };
}

export const getList = async (agent: Agent, id: string) => (await agent.get<ListDetail>(`/api/lists/${id}`)).body;
export const getIndex = async (agent: Agent) => (await agent.get<ListsResponse>('/api/lists')).body;
export const getPlaces = async (agent: Agent, id: string, query = '') =>
  (await agent.get<ListPlacesResponse>(`/api/lists/${id}/places${query}`)).body;
export const getRow = async (agent: Agent, id: string, rowId: string) =>
  (await agent.get<ListPlaceDetail>(`/api/lists/${id}/places/${rowId}`)).body;

export async function addOwn(agent: Agent, listId: string, placeIds: string[]) {
  const res = await agent.post<{ added: number; linked: number; alreadyThere: number }>(
    `/api/lists/${listId}/places/from-own`,
    { placeIds },
  );
  if (res.status !== 200) throw new Error(`add own failed: ${JSON.stringify(res.body)}`);
  return res.body;
}
