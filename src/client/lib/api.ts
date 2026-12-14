import type { ApiError } from '@shared/api-types';
import { REQUEST_ID_HEADER } from '@shared/constants';

/** Error thrown by apiFetch; carries the request id to show in error toasts. */
export class ApiRequestError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly requestId?: string,
  ) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

/** Same-origin JSON fetch. Relative URLs only: the client never knows or hardcodes the domain. */
export async function apiFetch<T>(path: `/api/${string}`, init: RequestInit = {}): Promise<T> {
  const res = await fetch(path, {
    credentials: 'same-origin',
    ...init,
    headers: {
      Accept: 'application/json',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...init.headers,
    },
  });
  if (!res.ok) {
    let body: Partial<ApiError> = {};
    try {
      body = (await res.json()) as ApiError;
    } catch {
      /* not JSON */
    }
    throw new ApiRequestError(
      res.status,
      body.error?.code ?? 'http_error',
      body.error?.message ?? res.statusText,
      body.error?.requestId ?? res.headers.get(REQUEST_ID_HEADER) ?? undefined,
    );
  }
  return (await res.json()) as T;
}
