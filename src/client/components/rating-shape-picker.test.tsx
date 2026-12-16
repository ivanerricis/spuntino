import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import i18n, { initI18n } from '../i18n';
import { getPreferences, resetPreferences, setPreferences } from '../lib/preferences';
import { PROFILE, apiError, calls, json, mockApi, openAt } from '../test/harness';

beforeAll(() => {
  initI18n('it');
});
afterEach(async () => {
  act(() => toast.dismiss());
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetPreferences();
  window.history.pushState({}, '', '/');
  await i18n.changeLanguage('it');
});

const WITH_IMAGE = { ...PROFILE, ratingImage: 'k1' };
const png = () => new File(['x'], 'cuore.png', { type: 'image/png' });

describe('Rating shape (Aspetto)', () => {
  it('picks a shape on this device', async () => {
    mockApi({});
    openAt('/impostazioni/aspetto');
    await userEvent.click(await screen.findByRole('radio', { name: 'Cuori' }));
    expect(screen.getByRole('radio', { name: 'Cuori' })).toHaveAttribute('aria-checked', 'true');
    expect(getPreferences().rating).toBe('heart');
  });

  it('"La tua immagine" with no image yet opens the file picker', async () => {
    mockApi({});
    const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => undefined);
    openAt('/impostazioni/aspetto');
    await userEvent.click(await screen.findByRole('radio', { name: 'La tua immagine' }));
    expect(click).toHaveBeenCalled();
    expect(getPreferences().rating).not.toBe('custom');
  });

  it('uploads an image and uses it, then removes it and goes back to stars', async () => {
    let profile = PROFILE;
    const fetchMock = mockApi({
      'GET /api/profile': () => json(profile),
      'POST /api/profile/rating-image': () => {
        profile = WITH_IMAGE;
        return json(profile);
      },
      'DELETE /api/profile/rating-image': () => {
        profile = PROFILE;
        return json(profile);
      },
    });
    const user = userEvent.setup({ applyAccept: false });
    openAt('/impostazioni/aspetto');
    await user.upload(await screen.findByLabelText("Carica un'immagine"), png());
    expect(await screen.findByText('Immagine del voto salvata.')).toBeInTheDocument();
    expect(calls(fetchMock, 'POST', '/api/profile/rating-image')).toHaveLength(1);
    expect(getPreferences()).toMatchObject({ rating: 'custom', ratingImage: 'k1' });
    expect(screen.getByLabelText('Cambia immagine')).toBeInTheDocument();

    // Another shape, then back to the image already on the server: no new upload.
    await user.click(screen.getByRole('radio', { name: 'Pizze' }));
    await user.click(screen.getByRole('radio', { name: 'La tua immagine' }));
    expect(getPreferences()).toMatchObject({ rating: 'custom', ratingImage: 'k1' });
    expect(calls(fetchMock, 'POST', '/api/profile/rating-image')).toHaveLength(1);

    await user.click(screen.getByRole('button', { name: 'Rimuovi immagine' }));
    expect(await screen.findByText('Immagine rimossa: si torna alle stelle.')).toBeInTheDocument();
    expect(getPreferences().rating).toBe('star');
  });

  it('refuses a file of the wrong type and shows upload errors', async () => {
    const fetchMock = mockApi({ 'POST /api/profile/rating-image': () => apiError(413, 'payload_too_large') });
    const user = userEvent.setup({ applyAccept: false });
    openAt('/impostazioni/aspetto');
    const input = await screen.findByLabelText("Carica un'immagine");
    await user.upload(input, new File(['x'], 'a.gif', { type: 'image/gif' }));
    expect(await screen.findByText('Formato non supportato: usa una foto JPEG, PNG o WebP.')).toBeInTheDocument();
    expect(calls(fetchMock, 'POST', '/api/profile/rating-image')).toHaveLength(0);

    await user.upload(input, png());
    expect(await screen.findByText('La foto è troppo grande: il massimo è 10 MB.')).toBeInTheDocument();
    expect(getPreferences().rating).toBe('star');
  });

  it('an image removed on another device falls back to stars here', async () => {
    setPreferences({ rating: 'custom', ratingImage: 'gone' });
    mockApi({});
    openAt('/impostazioni/aspetto');
    await waitFor(() => expect(getPreferences().rating).toBe('star'));
  });

  it('an image changed on another device is followed here', async () => {
    setPreferences({ rating: 'custom', ratingImage: 'old' });
    mockApi({ 'GET /api/profile': () => json(WITH_IMAGE) });
    openAt('/impostazioni/aspetto');
    await waitFor(() => expect(getPreferences()).toMatchObject({ rating: 'custom', ratingImage: 'k1' }));
  });
});
