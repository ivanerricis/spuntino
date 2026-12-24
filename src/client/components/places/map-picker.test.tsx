import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { initI18n } from '../../i18n';
import { calls, json, mockApi } from '../../test/harness';
import { MapPickerDialog } from './map-picker';

vi.mock('./place-map', () => ({
  default: ({ onChange }: { onChange: (c: { lat: number; lng: number }) => void }) => (
    <button type="button" onClick={() => onChange({ lat: 45.4, lng: 9.1 })}>
      tap the map
    </button>
  ),
}));

beforeAll(() => {
  initI18n('it');
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const busy = (retryAfter: number) =>
  json({ error: { code: 'rate_limited', message: 'x', requestId: 'r', retryAfter } }, 429);

async function tap(answers: Array<() => Response>) {
  let n = 0;
  const fetchMock = mockApi({ 'GET /api/geocode/reverse': () => answers[Math.min(n++, answers.length - 1)]!() });
  const config = { tileUrl: '', attribution: '', geocodingEnabled: true, suggestEnabled: false };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MapPickerDialog open onOpenChange={vi.fn()} config={config} start={null} onPick={vi.fn()} />
    </QueryClientProvider>,
  );
  await userEvent.click(await screen.findByRole('button', { name: 'tap the map' }));
  return () => calls(fetchMock, 'GET', '/api/geocode/reverse').length;
}

describe('Map picker: address of the tapped point', () => {
  const found = () => json({ result: { label: 'Via Roma 1, Milano', name: null, kind: null, lat: 45.4, lng: 9.1 } });

  it('asks once more after a short wait', async () => {
    const asked = await tap([() => busy(0.01), found]);
    expect(await screen.findByText('Via Roma 1, Milano', {}, { timeout: 3000 })).toBeInTheDocument();
    expect(asked()).toBe(2);
  });

  it('does not keep trying when the service asks to wait long', async () => {
    const timeouts = vi.spyOn(globalThis, 'setTimeout');
    const asked = await tap([() => busy(60)]);
    await waitFor(() => expect(asked()).toBe(1), { timeout: 3000 });
    expect(await screen.findByText(/Nessun indirizzo trovato qui/)).toBeInTheDocument();
    expect(timeouts.mock.calls.filter(([, ms]) => ms === 60_000)).toEqual([]);
    timeouts.mockRestore();
  });
});

describe('Map picker: choosing the point', () => {
  const answer = { label: 'Via Roma 1, Milano', name: null, kind: null, lat: 45.4, lng: 9.1 };
  const config = { tileUrl: '', attribution: '', geocodingEnabled: true, suggestEnabled: false };

  function mount(reverse: () => Response | Promise<Response>) {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const fetchMock = mockApi({ 'GET /api/geocode/reverse': reverse });
    const onPick = vi.fn();
    const onOpenChange = vi.fn();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MapPickerDialog open onOpenChange={onOpenChange} config={config} start={null} onPick={onPick} />
      </QueryClientProvider>,
    );
    return {
      onPick,
      onOpenChange,
      tapMap: async () => user.click(await screen.findByRole('button', { name: 'tap the map' })),
      press: (name: string) => user.click(screen.getByRole('button', { name })),
      asked: () => calls(fetchMock, 'GET', '/api/geocode/reverse').length,
      // Longer than the pause before the address is asked.
      settle: () => act(() => vi.advanceTimersByTimeAsync(2000)),
    };
  }
  const confirm = 'Usa questo punto';

  it('hands over the point with its address, only once a point was tapped', async () => {
    const map = mount(() => json({ result: answer }));
    expect(screen.getByRole('button', { name: confirm })).toBeDisabled();
    await map.tapMap();
    await map.settle();
    expect(screen.getByText('Via Roma 1, Milano')).toBeInTheDocument();
    await map.press(confirm);
    expect(map.onPick).toHaveBeenCalledWith({ coords: { lat: 45.4, lng: 9.1 }, place: answer });
    expect(map.onOpenChange).toHaveBeenCalledWith(false);
  });

  it('the point can be used also where there is no address', async () => {
    const map = mount(() => json({ result: null }));
    await map.tapMap();
    await map.settle();
    await map.press(confirm);
    expect(map.onPick).toHaveBeenCalledWith({ coords: { lat: 45.4, lng: 9.1 }, place: null });
  });

  it('"Annulla" picks nothing', async () => {
    const map = mount(() => json({ result: answer }));
    await map.tapMap();
    await map.press('Annulla');
    expect(map.onPick).not.toHaveBeenCalled();
    expect(map.onOpenChange).toHaveBeenCalledWith(false);
  });

  it('asks for one address when the pin is moved again at once, and drops a late older answer', async () => {
    const releases: Array<(label: string) => void> = [];
    const map = mount(
      () =>
        new Promise<Response>((ok) => {
          releases.push((label) => ok(json({ result: { ...answer, label } })));
        }),
    );
    await map.tapMap();
    await map.tapMap();
    await map.settle();
    expect(map.asked()).toBe(1);

    await map.tapMap();
    await map.settle();
    expect(map.asked()).toBe(2);
    await act(async () => releases[1]!('Via Nuova 2'));
    expect(await screen.findByText('Via Nuova 2')).toBeInTheDocument();
    await act(async () => releases[0]!('Via Vecchia 1'));
    await map.settle();
    expect(screen.queryByText('Via Vecchia 1')).not.toBeInTheDocument();
  });

  it('never hands over the address of the previous point with the new one', async () => {
    let release = () => {};
    const map = mount(
      () =>
        new Promise<Response>((ok) => {
          release = () => ok(json({ result: answer }));
        }),
    );
    await map.tapMap();
    await map.settle();
    expect(map.asked()).toBe(1);
    // Moved again while the first answer is on its way: it comes before the new point is even asked.
    await map.tapMap();
    await act(async () => release());
    expect(screen.queryByText('Via Roma 1, Milano')).not.toBeInTheDocument();
    await map.press(confirm);
    expect(map.onPick).toHaveBeenCalledWith({ coords: { lat: 45.4, lng: 9.1 }, place: null });
  });
});
