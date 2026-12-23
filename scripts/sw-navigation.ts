/**
 * How the service worker answers page loads (used by vite.config.ts). The page comes from the network, because
 * its Content-Security-Policy header can change while the files do not (the map's tile server); the precached
 * copy is for when the network or the server cannot answer.
 *
 * Workbox copies these functions into sw.js as text: each one must not use anything outside its own body.
 */

/** The Cache Storage of the service worker (not in the Node typings this file is checked with). */
declare const caches: { match(url: string, options: { ignoreSearch: boolean }): Promise<Response | undefined> };

export const isPageLoad = ({ request, url }: { request: { mode: string }; url: { pathname: string } }) =>
  request.mode === 'navigate' && !/^\/(?:api\/|healthz$|readyz$)/.test(url.pathname);

export async function pageFromNetwork({ request }: { request: Request }): Promise<Response> {
  const network = fetch(request);
  // No answer, or a 5xx (the proxy's page while Spuntino is down): the app shell says it better. A redirect
  // (opaque here) is not followed either: the shell opens, as it always did.
  const usable = network.then(
    (res) => (res.type !== 'opaqueredirect' && res.status < 500 ? res : null),
    () => null,
  );
  const answer = await Promise.race([usable, new Promise<null>((resolve) => setTimeout(resolve, 3000, null))]);
  // The precache keys carry a revision in the query string. Without a copy, whatever the network says.
  return answer ?? (await caches.match('/index.html', { ignoreSearch: true })) ?? network;
}
