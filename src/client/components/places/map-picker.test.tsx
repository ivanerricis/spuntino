import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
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
afterEach(() => vi.unstubAllGlobals());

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
