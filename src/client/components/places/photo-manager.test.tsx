import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { PhotoDto } from '@shared/places';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { initI18n } from '@/i18n';
import { ApiRequestError } from '@/lib/api';
import { checkImageFile } from './photo-files';
import { PhotoManager } from './photo-manager';
import type * as PlacesModule from '@/lib/places';

const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
vi.mock('sonner', () => ({ toast }));
const api = vi.hoisted(() => ({
  uploadPhoto: vi.fn(async (..._: unknown[]) => ({})),
  removePhoto: vi.fn(async (..._: unknown[]) => undefined),
  reorderPhotos: vi.fn(async (..._: unknown[]) => undefined),
}));
vi.mock('@/lib/places', async (importOriginal) => ({
  ...(await importOriginal<typeof PlacesModule>()),
  placesApi: api,
}));

beforeAll(() => {
  initI18n('it');
});
afterEach(() => {
  vi.clearAllMocks();
});

const photo = (id: string): PhotoDto => ({ id, url: `/u/${id}.webp`, thumbUrl: `/u/${id}-t.webp` }) as PhotoDto;
const jpeg = (name = 'a.jpg', size = 1000) => new File([new Uint8Array(size)], name, { type: 'image/jpeg' });

function mount(photos: PhotoDto[]) {
  const client = new QueryClient();
  return render(
    <QueryClientProvider client={client}>
      <PhotoManager placeId="p1" photos={photos} />
    </QueryClientProvider>,
  );
}
const fileInput = (container: HTMLElement) => container.querySelector<HTMLInputElement>('input[type="file"]')!;

describe('checkImageFile', () => {
  it('accepts JPEG, PNG and WebP up to 10 MB', () => {
    expect(checkImageFile(jpeg())).toBeNull();
    expect(checkImageFile(new File(['x'], 'a.png', { type: 'image/png' }))).toBeNull();
    expect(checkImageFile(new File(['x'], 'a.heic', { type: 'image/heic' }))).toBe('unsupported_media_type');
    expect(checkImageFile(jpeg('big.jpg', 10 * 1024 * 1024 + 1))).toBe('payload_too_large');
  });
});

describe('PhotoManager', () => {
  it('uploads the valid files, skips the others with a reason, and says how many arrived', async () => {
    const { container } = mount([]);
    expect(screen.getByText('0 di 10')).toBeInTheDocument();
    await userEvent.upload(fileInput(container), [jpeg('a.jpg'), jpeg('b.jpg')], { applyAccept: false });
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('2 foto aggiunte'));
    expect(api.uploadPhoto).toHaveBeenCalledTimes(2);
    expect(api.uploadPhoto.mock.calls[0]![0]).toBe('p1');

    await userEvent.upload(fileInput(container), [new File(['x'], 'a.gif', { type: 'image/gif' })], {
      applyAccept: false,
    });
    expect(toast.error).toHaveBeenCalledWith('Formato non supportato: usa una foto JPEG, PNG o WebP.');
    expect(api.uploadPhoto).toHaveBeenCalledTimes(2);
  });

  it('never goes past 10 photos', async () => {
    const { container } = mount(['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(photo));
    await userEvent.upload(fileInput(container), [jpeg('a.jpg'), jpeg('b.jpg')], { applyAccept: false });
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Foto aggiunta'));
    expect(api.uploadPhoto).toHaveBeenCalledTimes(1);
    expect(toast.error).toHaveBeenCalledWith('Puoi aggiungere al massimo 10 foto per luogo.');
  });

  it('with 10 photos there is no add tile', () => {
    const { container } = mount(['1', '2', '3', '4', '5', '6', '7', '8', '9', '10'].map(photo));
    expect(fileInput(container)).toBeNull();
  });

  it('a failed upload shows the server reason', async () => {
    api.uploadPhoto.mockRejectedValueOnce(new ApiRequestError(413, 'payload_too_large', 'x'));
    const { container } = mount([]);
    await userEvent.upload(fileInput(container), [jpeg()], { applyAccept: false });
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('La foto è troppo grande: il massimo è 10 MB.'));
  });

  it('moves photos left and right and removes them', async () => {
    mount([photo('a'), photo('b'), photo('c')]);
    expect(screen.queryByRole('button', { name: 'Sposta la foto 1 indietro' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sposta la foto 3 avanti' })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Sposta la foto 1 avanti' }));
    await waitFor(() => expect(api.reorderPhotos).toHaveBeenCalledWith('p1', ['b', 'a', 'c']));
    await userEvent.click(screen.getByRole('button', { name: 'Sposta la foto 3 indietro' }));
    await waitFor(() => expect(api.reorderPhotos).toHaveBeenLastCalledWith('p1', ['a', 'c', 'b']));

    await userEvent.click(screen.getByRole('button', { name: 'Elimina la foto 2' }));
    expect(await screen.findByRole('alertdialog', { name: 'Eliminare la foto 2?' })).toBeInTheDocument();
    expect(api.removePhoto).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Elimina' }));
    await waitFor(() => expect(api.removePhoto).toHaveBeenCalledWith('p1', 'b'));
    expect(toast.success).toHaveBeenCalledWith('Foto eliminata');
  });

  it('a failed action shows the error', async () => {
    api.removePhoto.mockRejectedValueOnce(new ApiRequestError(404, 'not_found', 'x'));
    mount([photo('a')]);
    await userEvent.click(screen.getByRole('button', { name: 'Elimina la foto 1' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Elimina' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Non trovato: forse è stato eliminato.'));
  });
});

describe('PhotoManager: the message counts what arrived', () => {
  it('says nothing about success when every upload fails', async () => {
    api.uploadPhoto.mockRejectedValue(new ApiRequestError(500, 'internal_error', 'x'));
    const { container } = mount([]);
    await userEvent.upload(fileInput(container), [jpeg('a.jpg'), jpeg('b.jpg')], { applyAccept: false });
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByText('Caricamento della foto…')).not.toBeInTheDocument());
    await new Promise((ok) => setTimeout(ok, 50));
    expect(toast.success).not.toHaveBeenCalled();
    api.uploadPhoto.mockResolvedValue({});
  });

  it('counts only the successful ones', async () => {
    api.uploadPhoto.mockRejectedValueOnce(new ApiRequestError(500, 'internal_error', 'x'));
    const { container } = mount([]);
    await userEvent.upload(fileInput(container), [jpeg('a.jpg'), jpeg('b.jpg')], { applyAccept: false });
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Foto aggiunta'));
  });
});
