import { afterEach, describe, expect, it, vi } from 'vitest';
import { isPhoto, photoFromCopy } from './sw-photos';

const BASE = 'https://spuntino.test';
const small = new Request(`${BASE}/api/photos/a?size=thumb`);
const full = new Request(`${BASE}/api/photos/a`);
const kept = new Response('small');

function stub(network: () => Promise<Response>, cached: Response | undefined = kept) {
  const match = vi.fn(async (_url: string, _options: object) => cached);
  const fetched = vi.fn(network);
  vi.stubGlobal('fetch', fetched);
  vi.stubGlobal('caches', { match });
  return { match, fetched };
}
const answers = (status: number) => () => Promise.resolve(new Response('server', { status }));
const offline = () => Promise.reject(new TypeError('offline'));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('photos in the service worker', () => {
  it('are the ones of this site, not the receipts', () => {
    const is = (pathname: string, sameOrigin = true) => isPhoto({ url: { pathname }, sameOrigin });
    expect(['/api/photos/a', '/api/profile/avatar/photo', '/api/profile/rating-image'].map((p) => is(p))).toEqual([
      true,
      true,
      true,
    ]);
    expect(['/api/visits/a/receipt', '/api/photos', '/api/profile'].map((p) => is(p))).toEqual([false, false, false]);
    expect(is('/api/photos/a', false)).toBe(false);
  });

  it('come from the network as always when there is no copy', async () => {
    const { match } = stub(answers(200));
    match.mockResolvedValue(undefined as never);
    expect(await (await photoFromCopy({ request: small })).text()).toBe('server');
  });

  it('small, come from the copy without asking the server', async () => {
    const { match, fetched } = stub(answers(200));
    expect(await photoFromCopy({ request: small })).toBe(kept);
    expect(match).toHaveBeenCalledWith(small.url, { cacheName: 'spuntino-offline' });
    expect(fetched).not.toHaveBeenCalled();
  });

  it('full size, come from the server when it answers', async () => {
    stub(answers(200));
    expect(await (await photoFromCopy({ request: full })).text()).toBe('server');
  });

  it.each([
    ['without a network', offline],
    ['when the server is down', answers(502)],
  ])('full size, are the small one %s', async (_, network) => {
    const { match } = stub(network);
    expect(await photoFromCopy({ request: full })).toBe(kept);
    expect(match).toHaveBeenCalledWith(small.url, { cacheName: 'spuntino-offline' });
  });

  it('full size, are the small one when the network is too slow', async () => {
    vi.useFakeTimers();
    stub(() => new Promise(() => undefined));
    const answer = photoFromCopy({ request: full });
    await vi.advanceTimersByTimeAsync(5000);
    expect(await answer).toBe(kept);
  });

  it('of the profile keep their own address', async () => {
    const { match } = stub(offline);
    const avatar = new Request(`${BASE}/api/profile/avatar/photo?v=1`);
    expect(await photoFromCopy({ request: avatar })).toBe(kept);
    expect(match).toHaveBeenCalledWith(avatar.url, { cacheName: 'spuntino-offline' });
  });
});
