import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { initI18n } from '@/i18n';
import { HomePage } from './home';

beforeAll(() => {
  initI18n('it');
});
afterEach(() => vi.unstubAllGlobals());

function renderHome() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <HomePage />
    </QueryClientProvider>,
  );
}

describe('HomePage', () => {
  it('shows the server version', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ name: 'spuntino', version: '9.9.9' }), { status: 200 })),
    );
    renderHome();
    expect(await screen.findByText('Versione 9.9.9')).toBeInTheDocument();
  });

  it('shows a readable error in the same reserved row when the API fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{}', { status: 500 })),
    );
    renderHome();
    expect(await screen.findByText('Impossibile leggere la versione del server.')).toBeInTheDocument();
    expect(screen.getByTestId('version')).toHaveClass('h-6');
  });
});
