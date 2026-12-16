/** Response of GET /api/version. */
export interface VersionInfo {
  name: string;
  version: string;
  /** Notes of the installed release on GitHub; null when the update check is off. */
  releaseNotesUrl: string | null;
}

/** Response of GET /healthz and /readyz. */
export interface HealthInfo {
  status: 'ok' | 'error';
  checks?: Record<string, 'ok' | 'error' | 'skipped'>;
}

/** Shape of every JSON error returned by the API. Never contains internal details. */
export interface ApiError {
  error: {
    code: string;
    message: string;
    requestId?: string;
    /** Per-field validation errors (field path → message key), shown under the inputs. */
    fields?: Record<string, string>;
    /** Seconds to wait, for 429 responses (also in the Retry-After header). */
    retryAfter?: number;
  };
}
