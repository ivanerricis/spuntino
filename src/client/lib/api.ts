import type { ApiError } from '@shared/api-types';
import { REQUEST_ID_HEADER, UPDATE_HEADER, VERSION_HEADER } from '@shared/constants';
import { noteServerVersion } from './pwa';
import { noteServerAnswer, noteServerUnreachable } from './server-update';

/** Error thrown by apiFetch; carries the request id to show in error toasts. */
export class ApiRequestError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly requestId?: string,
    /** Field → i18n key (validation and password-policy errors). */
    public readonly fields: Record<string, string> = {},
    /** Seconds to wait (429). */
    public readonly retryAfter?: number,
    /** Technical reason, when the server gives one (e.g. the SMTP error of a test email). */
    public readonly detail?: string,
  ) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

/** The API error envelope of a failed response as an ApiRequestError. */
export async function errorFrom(res: Response): Promise<ApiRequestError> {
  let body: Partial<ApiError> = {};
  try {
    body = (await res.json()) as ApiError;
  } catch {
    /* not JSON */
  }
  const detail = (body.error as { detail?: unknown } | undefined)?.detail ?? (body as { detail?: unknown }).detail;
  const retryHeader = Number(res.headers.get('Retry-After'));
  return new ApiRequestError(
    res.status,
    body.error?.code ?? 'http_error',
    body.error?.message ?? res.statusText,
    body.error?.requestId ?? res.headers.get(REQUEST_ID_HEADER) ?? undefined,
    body.error?.fields ?? {},
    body.error?.retryAfter ?? (Number.isFinite(retryHeader) && retryHeader > 0 ? retryHeader : undefined),
    typeof detail === 'string' ? detail : undefined,
  );
}

/** Same-origin JSON fetch. Relative URLs only: the client never knows or hardcodes the domain. */
export async function apiFetch<T>(path: `/api/${string}`, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      credentials: 'same-origin',
      ...init,
      headers: {
        Accept: 'application/json',
        ...(typeof init.body === 'string' ? { 'Content-Type': 'application/json' } : {}),
        ...init.headers,
      },
    });
  } catch (err) {
    if (navigator.onLine !== false) noteServerUnreachable();
    throw err;
  }
  const version = res.headers.get(VERSION_HEADER);
  // Spuntino always sends its version; without it the answer comes from the proxy in front.
  if (version) noteServerAnswer(res.headers.get(UPDATE_HEADER));
  else if (res.status >= 502 && res.status <= 504) noteServerUnreachable();
  noteServerVersion(version);
  if (!res.ok) throw await errorFrom(res);
  // 204 No Content (logout, revoke…): nothing to parse.
  if (res.status === 204 || res.headers.get('content-length') === '0') return undefined as T;
  return (await res.json()) as T;
}

/** POST/PUT/PATCH/DELETE helper with a JSON body. */
export function apiSend<T>(
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: `/api/${string}`,
  body?: unknown,
): Promise<T> {
  return apiFetch<T>(path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}

/** Multipart upload of one image (field "file"); the browser sets the multipart boundary. */
export function apiUpload<T>(path: `/api/${string}`, file: Blob, method: 'POST' | 'PUT' = 'POST'): Promise<T> {
  const form = new FormData();
  form.append('file', file);
  return apiFetch<T>(path, { method, body: form });
}
