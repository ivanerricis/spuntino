import type { MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { ApiException, exceptionResponse } from './errors';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
export const MAX_BODY_BYTES = 64 * 1024;

/**
 * CSRF defence for state-changing API calls (on top of SameSite=Lax): the Origin must be ours, or,
 * when the browser sends none, Sec-Fetch-Site must say same-origin.
 */
export function originCheck(origin: string): MiddlewareHandler {
  return async (c, next) => {
    if (SAFE_METHODS.has(c.req.method)) return next();
    const got = c.req.header('origin');
    const ok = got !== undefined ? got === origin : c.req.header('sec-fetch-site') === 'same-origin';
    if (!ok) throw new ApiException(403, 'csrf');
    return next();
  };
}

/** Requests that carry a body must be JSON (the API accepts nothing else). */
export const jsonOnly: MiddlewareHandler = async (c, next) => {
  if (!SAFE_METHODS.has(c.req.method)) {
    const type = c.req.header('content-type');
    const hasBody =
      type !== undefined ||
      Number(c.req.header('content-length') ?? 0) > 0 ||
      c.req.header('transfer-encoding') !== undefined;
    if (hasBody && type?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
      throw new ApiException(415, 'unsupported_media_type');
    }
  }
  return next();
};

export const apiBodyLimit = bodyLimit({
  maxSize: MAX_BODY_BYTES,
  onError: (c) => exceptionResponse(c, new ApiException(413, 'payload_too_large')),
});
