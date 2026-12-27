import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { initI18n } from '../../i18n';
import { PLACE, bodyOf, calls, json, mockApi, openAt, summary } from '../../test/harness';

beforeAll(() => {
  initI18n('it');
});
afterEach(() => {
  vi.unstubAllGlobals();
  window.history.pushState({}, '', '/');
});

const edit = (tags: string[], own: string[]) => {
  const place = { ...PLACE, tags };
  const fetchMock = mockApi({
    [`GET /api/places/${PLACE.id}`]: () => json(place),
    [`PUT /api/places/${PLACE.id}`]: (init) => json({ ...place, ...(bodyOf(init) as object) }),
    'GET /api/places/tags': () => json({ tags: own }),
  });
  openAt(`/luoghi/${PLACE.id}/modifica`);
  const saved = async () => {
    await userEvent.click(screen.getByRole('button', { name: /^Salva/ }));
    await waitFor(() => expect(calls(fetchMock, 'PUT', `/api/places/${PLACE.id}`)).toHaveLength(1));
    return (bodyOf(calls(fetchMock, 'PUT', `/api/places/${PLACE.id}`)[0]![1]) as { tags: string[] }).tags;
  };
  return { saved };
};
const group = () => screen.findByRole('group', { name: 'Etichette' });

describe('tags in the form', () => {
  it('taps the ones already used, takes one off, and writes a new one', async () => {
    const { saved } = edit(['Romantico'], ['Con amici', 'Romantico']);
    const tags = within(await group());
    const friends = await tags.findByRole('button', { name: 'Con amici' });
    expect(tags.getByRole('button', { name: 'Romantico' })).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(friends);
    await userEvent.click(tags.getByRole('button', { name: 'Romantico' }));
    await userEvent.click(tags.getByRole('button', { name: 'Nuova' }));
    // Enter adds the tag and does not save the place; the field stays for the next one.
    await userEvent.type(screen.getByLabelText('Nuova etichetta'), 'Vista mare{Enter}');
    expect(tags.getByRole('button', { name: 'Vista mare' })).toHaveAttribute('aria-pressed', 'true');
    // The same one with other capitals is not a new one.
    await userEvent.type(screen.getByLabelText('Nuova etichetta'), 'ROMANTICO');
    await userEvent.click(screen.getByRole('button', { name: 'Aggiungi' }));
    expect(screen.queryByLabelText('Nuova etichetta')).not.toBeInTheDocument();
    expect(tags.getByRole('button', { name: 'Nuova' })).toHaveFocus();
    expect(await saved()).toEqual(['Con amici', 'Vista mare', 'Romantico']);
  });

  it('offers a few ideas to who has none, and saves only those chosen', async () => {
    const { saved } = edit([], []);
    await userEvent.click(await within(await group()).findByRole('button', { name: 'Economico' }));
    expect(await saved()).toEqual(['Economico']);
  });

  it('what was written is kept without tapping "Aggiungi"; Esc throws it away', async () => {
    const { saved } = edit([], ['Con amici']);
    const tags = within(await group());
    await userEvent.click(await tags.findByRole('button', { name: 'Nuova' }));
    await userEvent.type(screen.getByLabelText('Nuova etichetta'), 'No{Escape}');
    expect(screen.queryByLabelText('Nuova etichetta')).not.toBeInTheDocument();
    expect(tags.getByRole('button', { name: 'Nuova' })).toHaveFocus();
    await userEvent.click(tags.getByRole('button', { name: 'Nuova' }));
    await userEvent.type(screen.getByLabelText('Nuova etichetta'), 'Terrazza');
    expect(await saved()).toEqual(['Terrazza']);
  });

  it('one written with other capitals on this place is on, and can be taken off', async () => {
    const { saved } = edit(['con amici'], ['Con amici']);
    const tag = await within(await group()).findByRole('button', { name: 'Con amici' });
    expect(tag).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(tag);
    expect(tag).toHaveAttribute('aria-pressed', 'false');
    expect(await saved()).toEqual([]);
  });

  it('writing the tenth keeps the focus in the group', async () => {
    const nine = Array.from({ length: 9 }, (_, i) => `Etichetta ${i}`);
    edit(nine, nine);
    const tags = within(await group());
    await userEvent.click(await tags.findByRole('button', { name: 'Nuova' }));
    await userEvent.type(screen.getByLabelText('Nuova etichetta'), 'Ultima{Enter}');
    expect(screen.queryByLabelText('Nuova etichetta')).not.toBeInTheDocument();
    expect(document.activeElement).toContainElement(await group());
    expect(document.body).not.toHaveFocus();
  });

  it('with ten there is no room for more until one is taken off', async () => {
    const ten = Array.from({ length: 10 }, (_, i) => `Etichetta ${i}`);
    edit(ten, [...ten, 'Altra']);
    const tags = within(await group());
    expect(await tags.findByRole('button', { name: 'Altra' })).toBeDisabled();
    expect(tags.queryByRole('button', { name: 'Nuova' })).not.toBeInTheDocument();
    await userEvent.click(tags.getByRole('button', { name: 'Etichetta 0' }));
    expect(tags.getByRole('button', { name: 'Altra' })).toBeEnabled();
  });
});

it('in the page of a place each tag opens the places that have it', async () => {
  mockApi({ [`GET /api/places/${PLACE.id}`]: () => json({ ...PLACE, tags: ['Con amici'] }) });
  openAt(`/luoghi/${PLACE.id}`);
  expect(await screen.findByRole('link', { name: 'Con amici' })).toHaveAttribute('href', '/?etichette=Con+amici');
});

it('filters the list by more than one tag, and takes one off from the chips', async () => {
  const fetchMock = mockApi({
    'GET /api/places': () => json({ items: [summary(PLACE)], total: 1, counts: { toVisit: 1, visited: 0 } }),
    'GET /api/places/tags': () => json({ tags: ['Con amici', 'Economico'] }),
  });
  openAt('/');
  await screen.findByText(PLACE.name);
  await userEvent.click(screen.getByRole('button', { name: 'Filtri' }));
  const sheet = within(await screen.findByRole('dialog'));
  await userEvent.click(sheet.getByRole('button', { name: 'Con amici' }));
  await userEvent.click(sheet.getByRole('button', { name: 'Economico' }));
  await userEvent.click(sheet.getByRole('button', { name: 'Mostra i risultati' }));
  await waitFor(() => expect(window.location.search).toBe('?etichette=Con+amici%2CEconomico'));
  const asked = () => fetchMock.mock.calls.map(([url]) => decodeURIComponent(String(url)));
  await waitFor(() => expect(asked().some((u) => u.includes('tags=Con+amici,Economico'))).toBe(true));
  await userEvent.click(await screen.findByRole('button', { name: 'Togli il filtro Con amici' }));
  expect(window.location.search).toBe('?etichette=Economico');
});
