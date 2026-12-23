import { afterEach, describe, expect, it, vi } from 'vitest';
import { isPageLoad, pageFromNetwork } from './sw-navigation';

const request = new Request('https://spuntino.test/luoghi');
const shell = new Response('shell');

function stub(network: () => Promise<Response>, cached: Response | undefined = shell) {
  const match = vi.fn(async () => cached);
  vi.stubGlobal('fetch', vi.fn(network));
  vi.stubGlobal('caches', { match });
  return match;
}
const answers = (status: number) => () => Promise.resolve(new Response('server', { status }));
const offline = () => Promise.reject(new TypeError('offline'));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('page loads in the service worker', () => {
  it('are the navigations, except the API and the health checks', () => {
    const is = (pathname: string, mode = 'navigate') => isPageLoad({ request: { mode }, url: { pathname } });
    expect(['/', '/luoghi/abc', '/apice'].map((p) => is(p))).toEqual([true, true, true]);
    expect(['/api/export', '/healthz', '/readyz'].map((p) => is(p))).toEqual([false, false, false]);
    expect(is('/assets/app.js', 'no-cors')).toBe(false);
  });

  it.each([200, 404])('come from the network when it answers %i', async (status) => {
    stub(answers(status));
    await expect((await pageFromNetwork({ request })).text()).resolves.toBe('server');
  });

  it.each([
    ['offline', offline],
    ['behind a proxy answering 502', answers(502)],
    ['on a 530 of the tunnel', () => Promise.resolve({ status: 530 } as Response)],
    ['on a redirect', () => Promise.resolve({ status: 0, type: 'opaqueredirect' } as Response)],
  ])('fall back to the precached shell %s', async (_, network) => {
    const match = stub(network);
    await expect(pageFromNetwork({ request })).resolves.toBe(shell);
    expect(match).toHaveBeenCalledWith('/index.html', { ignoreSearch: true });
  });

  it('do not wait for a network that hangs', async () => {
    vi.useFakeTimers();
    stub(() => new Promise<Response>(() => {}));
    const answer = pageFromNetwork({ request });
    await vi.advanceTimersByTimeAsync(3000);
    await expect(answer).resolves.toBe(shell);
  });

  it('without a cached copy give what the network gives', async () => {
    stub(answers(503), undefined);
    vi.stubGlobal('caches', { match: async () => undefined });
    expect((await pageFromNetwork({ request })).status).toBe(503);
  });
});
