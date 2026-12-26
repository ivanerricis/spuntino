import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import i18n, { initI18n } from '../i18n';
import { resetPreferences, setPreferences } from '../lib/preferences';
import { PROFILE, apiError, bodyOf, calls, json, mockApi, openAt } from '../test/harness';

beforeAll(() => {
  initI18n('it');
});
afterEach(async () => {
  resetPreferences();
  vi.unstubAllGlobals();
  window.history.pushState({}, '', '/');
  await i18n.changeLanguage('it');
});

describe('Profile', () => {
  it('shows the numbers and saves the details', async () => {
    const fetchMock = mockApi({
      'PUT /api/profile': (init) => json({ ...PROFILE, ...(bodyOf(init) as object) }),
    });
    openAt('/profilo');
    expect(await screen.findByText('luoghi salvati')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /2\s*da visitare/ })).toHaveAttribute('href', '/da-visitare');
    expect(screen.getByLabelText(/Città di casa/)).toHaveValue('Napoli');

    await userEvent.type(screen.getByLabelText(/Nome da mostrare/), 'Mario R.');
    await userEvent.click(screen.getByRole('button', { name: 'Salva' }));
    expect(await screen.findByText('Profilo salvato')).toBeInTheDocument();
    expect(bodyOf(calls(fetchMock, 'PUT', '/api/profile')[0]![1])).toMatchObject({ displayName: 'Mario R.' });
  });

  it('leads to the achievements when they are not in the bottom bar', async () => {
    mockApi({});
    setPreferences({ navFourth: 'map' });
    openAt('/profilo');
    await screen.findByText('luoghi salvati');
    expect(within(screen.getByRole('main')).getByRole('link', { name: 'Traguardi' })).toHaveAttribute(
      'href',
      '/traguardi',
    );
    act(() => resetPreferences());
    expect(within(screen.getByRole('main')).queryByRole('link', { name: 'Traguardi' })).not.toBeInTheDocument();
  });

  it('a name that is too long is flagged before sending', async () => {
    const fetchMock = mockApi({});
    openAt('/profilo');
    const field = await screen.findByLabelText(/Nome da mostrare/);
    field.removeAttribute('maxlength');
    await userEvent.type(field, 'x'.repeat(41));
    await userEvent.click(screen.getByRole('button', { name: 'Salva' }));
    expect(await screen.findByText('Il testo è troppo lungo.')).toBeInTheDocument();
    expect(calls(fetchMock, 'PUT', '/api/profile')).toHaveLength(0);
  });

  it('picks an illustration as avatar', async () => {
    const fetchMock = mockApi({
      'PUT /api/profile/avatar': () =>
        json({ ...PROFILE, avatar: { kind: 'illustration', illustration: 'gelato', photoUrl: null } }),
    });
    openAt('/profilo');
    await userEvent.click(await screen.findByRole('button', { name: 'Cambia immagine del profilo' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Gelato' }));
    await waitFor(() => expect(calls(fetchMock, 'PUT', '/api/profile/avatar')).toHaveLength(1));
    expect(bodyOf(calls(fetchMock, 'PUT', '/api/profile/avatar')[0]![1])).toEqual({
      kind: 'illustration',
      key: 'gelato',
    });
    expect(await screen.findByText('Immagine del profilo aggiornata')).toBeInTheDocument();
  });

  it('refuses a file that is not an image before uploading', async () => {
    const fetchMock = mockApi({});
    openAt('/profilo');
    await userEvent.click(await screen.findByRole('button', { name: 'Cambia immagine del profilo' }));
    const dialog = await screen.findByRole('dialog');
    const input = dialog.querySelector('input[type=file]') as HTMLInputElement;
    await userEvent.upload(input, new File(['x'], 'doc.pdf', { type: 'application/pdf' }), { applyAccept: false });
    expect(await screen.findByText('Formato non supportato: usa una foto JPEG, PNG o WebP.')).toBeInTheDocument();
    expect(calls(fetchMock, 'POST', '/api/profile/avatar/photo')).toHaveLength(0);
  });

  it('says why the server refused the photo, and lets you try again', async () => {
    const fetchMock = mockApi({ 'POST /api/profile/avatar/photo': () => apiError(413, 'payload_too_large') });
    openAt('/profilo');
    await userEvent.click(await screen.findByRole('button', { name: 'Cambia immagine del profilo' }));
    const dialog = await screen.findByRole('dialog');
    const input = dialog.querySelector('input[type=file]') as HTMLInputElement;
    const photo = new File(['x'], 'me.jpg', { type: 'image/jpeg' });
    await userEvent.upload(input, photo);
    expect(await screen.findByText('La foto è troppo grande: il massimo è 10 MB.')).toBeInTheDocument();
    // The field is emptied, so choosing the same file again sends it again.
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Gelato' })).toBeEnabled());
    await userEvent.upload(input, photo);
    await waitFor(() => expect(calls(fetchMock, 'POST', '/api/profile/avatar/photo')).toHaveLength(2));
  });
});

describe('Your account', () => {
  it('exports my data as a file download', async () => {
    const createObjectURL = vi.fn(() => 'blob:export');
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() }));
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    mockApi({
      'GET /api/profile/export': () =>
        new Response('{"format":"spuntino-export"}', {
          headers: {
            'Content-Type': 'application/json',
            'Content-Disposition': 'attachment; filename="spuntino-mario.json"',
          },
        }),
    });
    openAt('/profilo');
    await userEvent.click(await screen.findByRole('button', { name: 'Esporta i miei dati' }));
    expect(await screen.findByText('Esportazione scaricata')).toBeInTheDocument();
    expect(createObjectURL).toHaveBeenCalled();
    expect(click).toHaveBeenCalled();
    click.mockRestore();
  });

  it('shows the error when the export fails', async () => {
    mockApi({ 'GET /api/profile/export': () => apiError(429, 'rate_limited') });
    openAt('/profilo');
    await userEvent.click(await screen.findByRole('button', { name: 'Esporta i miei dati' }));
    expect(await screen.findByText(/Riprova/)).toBeInTheDocument();
  });

  it('downloads the archive with the files through the browser, without loading it in the page', async () => {
    let href = '';
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      href = this.getAttribute('href') ?? '';
    });
    mockApi({});
    openAt('/profilo');
    await userEvent.click(await screen.findByRole('button', { name: 'Esporta con foto e scontrini' }));
    expect(href).toBe('/api/profile/export?format=zip');
    click.mockRestore();
  });

  it('shows the space used: alone without a limit, with a bar and a warning near the limit', async () => {
    mockApi({ 'GET /api/profile': () => json({ ...PROFILE, storage: { usedBytes: 12_300_000, limitBytes: null } }) });
    openAt('/profilo');
    expect(await screen.findByText(/Foto e scontrini: 12,3/)).toBeInTheDocument();
    expect(screen.queryByRole('meter', { name: /Foto e scontrini/ })).not.toBeInTheDocument();
    cleanup();
    mockApi({
      'GET /api/profile': () => json({ ...PROFILE, storage: { usedBytes: 95_000_000, limitBytes: 100_000_000 } }),
    });
    openAt('/profilo');
    expect(await screen.findByRole('meter', { name: /95.+su 100/ })).toHaveValue(95_000_000);
    expect(screen.getByText(/Lo spazio sta per finire/)).toBeInTheDocument();
  });

  it('deletes my account only with my username typed, then signs me out', async () => {
    let deleted = false;
    const fetchMock = mockApi({
      'POST /api/profile/delete-account': () => {
        deleted = true;
        return json({ purgeAfter: new Date().toISOString() });
      },
    });
    openAt('/profilo');
    await userEvent.click(await screen.findByRole('button', { name: 'Elimina il mio account' }));
    const dialog = await screen.findByRole('dialog', { name: 'Eliminare il tuo account?' });
    const confirm = within(dialog).getByRole('button', { name: 'Elimina account' });
    expect(confirm).toBeDisabled();
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Scrivi mario per confermare' }), 'Mario');
    await userEvent.click(confirm);
    await waitFor(() => expect(deleted).toBe(true));
    expect(bodyOf(calls(fetchMock, 'POST', '/api/profile/delete-account')[0]![1])).toEqual({ username: 'mario' });
    expect(await screen.findByRole('heading', { name: 'Bentornato!' })).toBeInTheDocument();
  });

  it('cancel closes the dialog without deleting', async () => {
    const fetchMock = mockApi({});
    openAt('/profilo');
    await userEvent.click(await screen.findByRole('button', { name: 'Elimina il mio account' }));
    const dialog = await screen.findByRole('dialog', { name: 'Eliminare il tuo account?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Annulla' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(calls(fetchMock, 'POST', '/api/profile/delete-account')).toHaveLength(0);
  });
});
