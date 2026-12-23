import type { Context, MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { UPLOAD_MAX_BYTES } from '@shared/places';
import type { AppEnv } from '../http/env';
import { ApiException, exceptionResponse } from '../http/errors';

/** Multipart framing on top of the file itself. */
export const MULTIPART_OVERHEAD_BYTES = 64 * 1024;

const PHOTO_UPLOAD = /^\/api\/(places|visits)\/[^/]+\/photos$/;
const RECEIPT_UPLOAD = /^\/api\/visits\/[^/]+\/receipt$/;
const PROFILE_UPLOADS = new Set(['/api/profile/avatar/photo', '/api/profile/rating-image']);

/** The only routes that accept multipart instead of JSON. */
export function isUploadRoute(method: string, path: string): boolean {
  if (method === 'PUT') return RECEIPT_UPLOAD.test(path);
  return method === 'POST' && (PHOTO_UPLOAD.test(path) || PROFILE_UPLOADS.has(path));
}

const MAX_UPLOAD_BODY_BYTES = UPLOAD_MAX_BYTES + MULTIPART_OVERHEAD_BYTES;

const uploadLimit = bodyLimit({
  maxSize: MAX_UPLOAD_BODY_BYTES,
  onError: (c) => exceptionResponse(c, new ApiException(413, 'payload_too_large')),
});

/** On upload routes: multipart/form-data only (size: see uploadGuard). Elsewhere `otherwise` runs. */
export const uploadAware =
  (...otherwise: MiddlewareHandler[]): MiddlewareHandler =>
  async (c, next) => {
    if (isUploadRoute(c.req.method, c.req.path)) {
      const type = c.req.header('content-type')?.split(';')[0]?.trim().toLowerCase();
      if (type !== 'multipart/form-data') throw new ApiException(415, 'unsupported_media_type');
      return next();
    }
    const run = async (i: number): Promise<Response | void> => {
      const mw = otherwise[i];
      if (!mw) return next();
      return mw(c, () => run(i + 1) as Promise<void>);
    };
    return run(0);
  };

/**
 * The upload size limit, after the session is known: bodyLimit reads a body of undeclared length into memory,
 * so without a session it is refused before that (a declared oversize is still told apart, from the header).
 */
export const uploadGuard: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (!isUploadRoute(c.req.method, c.req.path)) return next();
  if (c.get('auth')) return uploadLimit(c, next);
  if (Number(c.req.header('content-length') ?? 0) > MAX_UPLOAD_BODY_BYTES) {
    throw new ApiException(413, 'payload_too_large');
  }
  throw new ApiException(401, 'auth.unauthenticated');
};

/** Reads the single `file` field of a multipart body. Throws 400/413 as appropriate. */
export async function readUploadedFile(c: Context): Promise<Buffer> {
  let form: FormData;
  try {
    form = await c.req.formData();
  } catch {
    throw new ApiException(400, 'validation', { fields: { file: 'auth.errors.invalid' } });
  }
  const file = form.get('file');
  if (!(file instanceof File) || file.size === 0) {
    throw new ApiException(400, 'validation', { fields: { file: 'auth.errors.required' } });
  }
  if (file.size > UPLOAD_MAX_BYTES) throw new ApiException(413, 'payload_too_large');
  return Buffer.from(await file.arrayBuffer());
}
