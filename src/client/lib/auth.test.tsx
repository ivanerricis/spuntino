import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RestoreWatcher } from '@/components/restore-watcher';
import { startRestoreWatch, stopRestoreWatch } from '@/lib/restore-watch';
import { apiError, json, ME } from '../test/harness';
import { ME_KEY, signedOut, useMe } from './auth';

afterEach(() => {
  stopRestoreWatch();
  vi.unstubAllGlobals();
});

/** What the gate does: the pages, with their queries, only while there is a user. */
function Gate({ places }: { places: () => Promise<string> }) {
  const me = useMe();
  if (me.isPending) return <p>attesa</p>;
  return me.data ? <Page places={places} /> : <p>accesso</p>;
}
function Page({ places }: { places: () => Promise<string> }) {
  return <p>{useQuery({ queryKey: ['places'], queryFn: places }).data}</p>;
}

function setup(answer: () => Response) {
  const state = { answer };
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => state.answer()),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const places = vi.fn(async () => 'il mio posto');
  render(
    <QueryClientProvider client={client}>
      <Gate places={places} />
    </QueryClientProvider>,
  );
  return { state, client, places };
}

describe('a session that ends by itself', () => {
  it('leaves nothing of the previous user in the cache', async () => {
    const { state, client, places } = setup(() => json(ME));
    await screen.findByText('il mio posto');
    client.setQueryData(['places', 'detail'], 'altro');

    state.answer = () => apiError(401, 'auth.unauthenticated');
    await client.refetchQueries({ queryKey: ME_KEY });

    await screen.findByText('accesso');
    expect(client.getQueryData(ME_KEY)).toBeNull();
    expect(
      client
        .getQueryCache()
        .getAll()
        .map((q) => q.queryKey),
    ).toEqual([[...ME_KEY]]);
    // The page was gone before its query could ask again.
    expect(places).toHaveBeenCalledTimes(1);
  });

  it('keeps the cache on the first load without a user', async () => {
    const client = new QueryClient();
    client.setQueryData(['public'], 'resta');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => apiError(401, 'auth.unauthenticated')),
    );
    render(
      <QueryClientProvider client={client}>
        <Gate places={async () => ''} />
      </QueryClientProvider>,
    );
    await screen.findByText('accesso');
    await client.refetchQueries({ queryKey: ME_KEY });
    expect(client.getQueryData(['public'])).toBe('resta');
  });

  it('keeps the cache when /me fails for another reason', async () => {
    const { state, client } = setup(() => json(ME));
    await screen.findByText('il mio posto');
    state.answer = () => apiError(500, 'internal_error');
    await client.refetchQueries({ queryKey: ME_KEY });
    expect(client.getQueryData(['places'])).toBe('il mio posto');
  });

  it('does not stop the wait for a restore, which lives outside the gate', async () => {
    let done = false;
    const fetchMock = vi.fn(async () =>
      json(done ? { status: 'success', errorCode: null, committed: true } : { status: 'running' }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const client = new QueryClient();
    startRestoreWatch('r1');
    render(
      <QueryClientProvider client={client}>
        <RestoreWatcher />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    signedOut(client);
    done = true;
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument(), { timeout: 8000 });
  }, 15_000);
});
