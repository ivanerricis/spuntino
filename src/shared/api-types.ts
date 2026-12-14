/** Response of GET /api/version. */
export interface VersionInfo {
  name: string;
  version: string;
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
  };
}
