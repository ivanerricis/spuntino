import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initI18n } from '@/i18n';
import { PLACE, VISIT, apiError, bodyOf, calls, json, mockApi, visitedPlace } from '@/test/harness';
import { VisitDialog } from './visit-dialog';
import type { VisitDto } from '@shared/visits';

beforeAll(() => {
  initI18n('it');
});
beforeEach(() => {
  URL.createObjectURL = vi.fn(() => 'blob:receipt');
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => {
  act(() => void toast.dismiss());
  vi.unstubAllGlobals();
});

const jpeg = (name: string) => new File(['x'], name, { type: 'image/jpeg' });

function mount(visit?: VisitDto) {
  const onOpenChange = vi.fn();
  const onDone = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <VisitDialog place={PLACE} visit={visit} open onOpenChange={onOpenChange} onDone={onDone} />
    </QueryClientProvider>,
  );
  return { onOpenChange, onDone, dialog: screen.getByRole('dialog') };
}
const answer = (visit: VisitDto) => json({ place: visitedPlace([visit]), visit }, 201);

describe('VisitDialog', () => {
  it('needs a rating, and keeps the details closed until asked', async () => {
    const fetchMock = mockApi({});
    const { dialog } = mount();
    expect(within(dialog).getByRole('heading', { name: "Com'è andata?" })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Aggiungi dettagli' })).toHaveAttribute('aria-expanded', 'false');
    expect(within(dialog).queryByLabelText('Recensione')).not.toBeVisible();

    await userEvent.click(within(dialog).getByRole('button', { name: 'Spunta!' }));
    expect(await within(dialog).findByText('Dai un voto da 0,5 a 5 stelle.')).toBeInTheDocument();
    expect(calls(fetchMock, 'POST', '/api/places/p1/visits')).toHaveLength(0);
    expect(within(dialog).getByRole('slider')).toHaveAttribute('aria-invalid', 'true');
  });

  it('sends the rating, the day and the details: "12,50" becomes 12.5, the currency is EUR unless changed', async () => {
    const visit = { ...VISIT, rating: 3.5, spent: 12.5, currency: 'EUR' };
    const fetchMock = mockApi({ 'POST /api/places/p1/visits': () => answer(visit) });
    const { dialog, onDone } = mount();
    within(dialog).getByRole('slider').focus();
    await userEvent.keyboard('{End}{ArrowLeft}{ArrowLeft}{ArrowLeft}');

    await userEvent.click(within(dialog).getByRole('button', { name: 'Aggiungi dettagli' }));
    await userEvent.type(within(dialog).getByLabelText('Recensione'), 'Buonissima');
    expect(within(dialog).getByText('10 di 5000 caratteri')).toBeInTheDocument();
    expect(within(dialog).getByRole('combobox', { name: 'Valuta' })).toHaveTextContent('EUR');
    await userEvent.type(within(dialog).getByLabelText('Importo speso'), '12,50');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Spunta!' }));

    await waitFor(() => expect(onDone).toHaveBeenCalled());
    const body = bodyOf(calls(fetchMock, 'POST', '/api/places/p1/visits')[0]![1]);
    expect(body).toMatchObject({ rating: 3.5, review: 'Buonissima', spent: 12.5, currency: 'EUR' });
    expect((body as { visitedOn: string }).visitedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  }, 30_000);

  it('sends the day that was picked', async () => {
    const fetchMock = mockApi({ 'POST /api/places/p1/visits': () => answer(VISIT) });
    const { dialog, onDone } = mount();
    within(dialog).getByRole('slider').focus();
    await userEvent.keyboard('{End}');
    const day = within(dialog).getByLabelText('Data della visita');
    fireEvent.change(day, { target: { value: '' } });
    expect(within(dialog).getByText('Scegli una data')).toBeInTheDocument();
    fireEvent.change(day, { target: { value: '2026-12-03' } });
    expect(within(dialog).queryByText('Scegli una data')).not.toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Spunta!' }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(bodyOf(calls(fetchMock, 'POST', '/api/places/p1/visits')[0]![1])).toMatchObject({ visitedOn: '2026-12-03' });
  });

  it('refuses an amount that is not a number and opens the details to show why', async () => {
    const fetchMock = mockApi({});
    const { dialog } = mount();
    within(dialog).getByRole('slider').focus();
    await userEvent.keyboard('{End}');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Aggiungi dettagli' }));
    await userEvent.type(within(dialog).getByLabelText('Importo speso'), 'dodici');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Spunta!' }));
    expect(await within(dialog).findByText('Scrivi un importo valido, ad esempio 12,50.')).toBeInTheDocument();
    expect(calls(fetchMock, 'POST', '/api/places/p1/visits')).toHaveLength(0);
  });

  it('uploads the photos and the receipt after the visit is saved', async () => {
    const photo = { id: 'ph1', width: 8, height: 6, url: '/api/photos/ph1', thumbUrl: '/api/photos/ph1?size=thumb' };
    const fetchMock = mockApi({
      'POST /api/places/p1/visits': () => answer(VISIT),
      'POST /api/visits/v1/photos': () => json(photo, 201),
      'PUT /api/visits/v1/receipt': () => json({ width: 8, height: 6, url: '/r', thumbUrl: '/r?size=thumb' }),
    });
    const { dialog, onDone } = mount();
    within(dialog).getByRole('slider').focus();
    await userEvent.keyboard('{End}');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Aggiungi dettagli' }));
    const inputs = dialog.querySelectorAll<HTMLInputElement>('input[type="file"]');
    await userEvent.upload(inputs[0]!, [jpeg('a.jpg'), jpeg('b.jpg')], { applyAccept: false });
    await userEvent.upload(inputs[1]!, jpeg('scontrino.jpg'), { applyAccept: false });
    expect(within(dialog).getByRole('img', { name: 'Foto dello scontrino' })).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Spunta!' }));

    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(calls(fetchMock, 'POST', '/api/visits/v1/photos')).toHaveLength(2);
    expect(calls(fetchMock, 'PUT', '/api/visits/v1/receipt')).toHaveLength(1);
  });

  it('keeps the visit when a photo and the receipt do not arrive, and says how many', async () => {
    const error = vi.spyOn(toast, 'error');
    let photos = 0;
    const fetchMock = mockApi({
      'POST /api/places/p1/visits': () => answer(VISIT),
      'POST /api/visits/v1/photos': () =>
        ++photos === 1 ? apiError(413, 'payload_too_large') : json({ id: 'ph2' }, 201),
      'PUT /api/visits/v1/receipt': () => apiError(500, 'internal'),
    });
    const { dialog, onDone, onOpenChange } = mount();
    within(dialog).getByRole('slider').focus();
    await userEvent.keyboard('{End}');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Aggiungi dettagli' }));
    const inputs = dialog.querySelectorAll<HTMLInputElement>('input[type="file"]');
    await userEvent.upload(inputs[0]!, [jpeg('a.jpg'), jpeg('b.jpg')], { applyAccept: false });
    await userEvent.upload(inputs[1]!, jpeg('scontrino.jpg'), { applyAccept: false });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Spunta!' }));

    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(onOpenChange).toHaveBeenCalledWith(false);
    // The failed photo does not stop the others.
    expect(calls(fetchMock, 'POST', '/api/visits/v1/photos')).toHaveLength(2);
    expect(error).toHaveBeenCalledWith('2 foto non sono state caricate.', undefined);
    error.mockRestore();
  });

  it('editing a visit that has details opens them, and saves with PUT; the receipt can be removed', async () => {
    const withDetails: VisitDto = {
      ...VISIT,
      review: 'Ottima',
      spent: 23.5,
      currency: 'USD',
      receipt: { width: 8, height: 6, url: '/r', thumbUrl: '/r?size=thumb' },
    };
    const fetchMock = mockApi({
      'PUT /api/visits/v1': () => json({ place: visitedPlace([withDetails]), visit: withDetails }),
      'DELETE /api/visits/v1/receipt': () => new Response(null, { status: 204 }),
    });
    const { dialog, onDone } = mount(withDetails);
    expect(within(dialog).getByRole('heading', { name: 'Modifica la visita' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Aggiungi dettagli' })).toHaveAttribute('aria-expanded', 'true');
    expect(within(dialog).getByLabelText('Recensione')).toHaveValue('Ottima');
    expect(within(dialog).getByLabelText('Importo speso')).toHaveValue('23,5');
    expect(within(dialog).getByRole('combobox', { name: 'Valuta' })).toHaveTextContent('USD');

    await userEvent.click(within(dialog).getByRole('button', { name: 'Togli lo scontrino' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Salva' }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(bodyOf(calls(fetchMock, 'PUT', '/api/visits/v1')[0]![1])).toMatchObject({
      rating: 4,
      review: 'Ottima',
      spent: 23.5,
      currency: 'USD',
      visitedOn: '2026-12-01',
    });
    expect(calls(fetchMock, 'DELETE', '/api/visits/v1/receipt')).toHaveLength(1);
  });
});
