/**
 * How the service worker answers for the photos (used by vite.config.ts), when "Leggi senza rete" is on: the small
 * ones from the copy on the device; without the network, the small one also in place of the full-size one.
 *
 * Workbox copies these functions into sw.js as text: each one must not use anything outside its own body.
 */

/** The Cache Storage of the service worker (not in the Node typings this file is checked with). */
declare const caches: { match(url: string, options: { cacheName: string }): Promise<Response | undefined> };

export const isPhoto = ({ url, sameOrigin }: { url: { pathname: string }; sameOrigin: boolean }) =>
  sameOrigin && /^\/api\/(?:photos\/[^/]+|profile\/(?:avatar\/photo|rating-image))$/.test(url.pathname);

export async function photoFromCopy({ request }: { request: Request }): Promise<Response> {
  const small = new URL(request.url);
  // The images of the profile have only one size.
  if (small.pathname.startsWith('/api/photos/')) small.search = '?size=thumb';
  // The cache of src/client/lib/offline.ts: it is not there with the option off, nor after "Esci".
  const kept = await caches.match(small.href, { cacheName: 'spuntino-offline' });
  if (!kept) return fetch(request);
  if (request.url === small.href) return kept;
  const usable = fetch(request).then(
    (res) => (res.status < 500 ? res : null),
    () => null,
  );
  const answer = await Promise.race([usable, new Promise<null>((resolve) => setTimeout(resolve, 5000, null))]);
  return answer ?? kept;
}
