import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { ApiError } from '@shared/api-types';

/** Every machine-readable error code the auth layer can return. Each one has an i18n key auth.errors.<name>. */
export const AUTH_ERROR_CODES = [
  'auth.invalid_credentials',
  'auth.too_many_attempts',
  'auth.unauthenticated',
  'auth.step_required',
  'auth.challenge_expired',
  'auth.invalid_code',
  'auth.reauth_required',
  'auth.2fa_required_for_admin',
  'auth.2fa_already_enabled',
  'auth.2fa_not_enabled',
  'auth.2fa_not_pending',
  'auth.cannot_revoke_current',
  'auth.forbidden',
] as const;
export type AuthErrorCode = (typeof AUTH_ERROR_CODES)[number];

/** Technical codes of the HTTP layer (not user-facing screens). */
export type HttpErrorCode =
  'validation' | 'csrf' | 'unsupported_media_type' | 'payload_too_large' | 'not_found' | 'internal_error';

const MESSAGES: Record<AuthErrorCode | HttpErrorCode, string> = {
  'auth.invalid_credentials': 'Credenziali non valide.',
  'auth.too_many_attempts': 'Troppi tentativi. Riprova più tardi.',
  'auth.unauthenticated': 'Accesso necessario.',
  'auth.step_required': 'Completa prima il passaggio di accesso richiesto.',
  'auth.challenge_expired': 'La verifica è scaduta. Accedi di nuovo.',
  'auth.invalid_code': 'Codice non valido.',
  'auth.reauth_required': 'Conferma di nuovo la tua identità.',
  'auth.2fa_required_for_admin': 'La verifica in due passaggi è obbligatoria per gli amministratori.',
  'auth.2fa_already_enabled': 'La verifica in due passaggi è già attiva.',
  'auth.2fa_not_enabled': 'La verifica in due passaggi non è attiva.',
  'auth.2fa_not_pending': 'Nessuna configurazione della verifica in due passaggi in corso.',
  'auth.cannot_revoke_current': 'Per chiudere questa sessione usa "Esci".',
  'auth.forbidden': 'Operazione non consentita.',
  validation: 'Dati non validi.',
  csrf: 'Richiesta non consentita.',
  unsupported_media_type: 'Formato della richiesta non supportato.',
  payload_too_large: 'Richiesta troppo grande.',
  not_found: 'Risorsa non trovata',
  internal_error: 'Errore interno. Riprova più tardi.',
};

/** Thrown from handlers and middleware; app.onError turns it into the JSON error envelope. */
export class ApiException extends Error {
  constructor(
    readonly status: ContentfulStatusCode,
    readonly code: AuthErrorCode | HttpErrorCode,
    readonly extra: { fields?: Record<string, string>; retryAfter?: number } = {},
  ) {
    super(code);
    this.name = 'ApiException';
  }
}

export function apiError(
  code: string,
  message: string,
  requestId?: string,
  extra: { fields?: Record<string, string>; retryAfter?: number } = {},
): ApiError {
  return { error: { code, message, ...(requestId ? { requestId } : {}), ...extra } };
}

export function exceptionResponse(c: Context, err: ApiException): Response {
  if (err.extra.retryAfter !== undefined) c.header('Retry-After', String(err.extra.retryAfter));
  const requestId = c.get('requestId') as string | undefined;
  return c.json(apiError(err.code, MESSAGES[err.code], requestId, err.extra), err.status);
}
