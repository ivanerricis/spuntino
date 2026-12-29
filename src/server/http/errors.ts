import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { ApiError } from '@shared/api-types';

/** Every machine-readable error code the auth layer can return. Each one has an i18n key auth.errors.<name>. */
export const AUTH_ERROR_CODES = [
  'auth.invalid_credentials',
  'auth.temporary_password_expired',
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
  'auth.token_invalid',
  'auth.token_expired',
  'auth.email_taken',
] as const;
export type AuthErrorCode = (typeof AUTH_ERROR_CODES)[number];

/** Technical codes of the HTTP layer (not user-facing screens). */
export type HttpErrorCode =
  | 'validation'
  | 'csrf'
  | 'unsupported_media_type'
  | 'payload_too_large'
  | 'not_found'
  | 'internal_error'
  | 'category_in_use'
  | 'photos_limit'
  | 'storage_limit'
  | 'list_limit'
  | 'list_full'
  | 'list_places_limit'
  | 'list_place_linked'
  | 'list_link_invalid'
  | 'geocoder_unavailable'
  | 'rate_limited'
  | 'user_exists'
  | 'last_admin'
  | 'self_action'
  | 'maintenance'
  | 'updating'
  | 'database_busy'
  | 'backup_busy'
  | 'backup_failed'
  | 'update_busy'
  | 'update_unavailable'
  | 'update_check_failed'
  | 'email.send_failed';

const MESSAGES: Record<AuthErrorCode | HttpErrorCode, string> = {
  'auth.temporary_password_expired': "La password temporanea è scaduta: chiedine una nuova all'amministratore.",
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
  'auth.token_invalid': 'Link non valido o già usato.',
  'auth.token_expired': 'Il link è scaduto. Richiedine uno nuovo.',
  'auth.email_taken': 'Questo indirizzo email è già in uso.',
  validation: 'Dati non validi.',
  csrf: 'Richiesta non consentita.',
  unsupported_media_type: 'Formato della richiesta non supportato.',
  payload_too_large: 'Richiesta troppo grande.',
  not_found: 'Risorsa non trovata',
  internal_error: 'Errore interno. Riprova più tardi.',
  category_in_use: 'La categoria è in uso e non può essere eliminata.',
  photos_limit: 'Hai raggiunto il numero massimo di foto per questo luogo.',
  storage_limit: 'Hai finito lo spazio per le foto e gli scontrini.',
  list_limit: 'Hai raggiunto il numero massimo di liste.',
  list_full: 'La lista ha già il numero massimo di persone.',
  list_places_limit: 'La lista ha raggiunto il numero massimo di luoghi.',
  list_place_linked: 'Questo luogo è già tra i tuoi.',
  list_link_invalid: 'Link di invito non valido o scaduto.',
  geocoder_unavailable: 'Ricerca indirizzi non disponibile al momento.',
  rate_limited: 'Troppe richieste. Riprova tra poco.',
  user_exists: 'Esiste già un utente con questo nome.',
  last_admin: 'Serve almeno un amministratore attivo.',
  self_action: 'Non puoi farlo sul tuo account da qui.',
  updating: 'Spuntino si sta aggiornando. Riprova tra qualche minuto.',
  maintenance: 'Manutenzione in corso. Riprova tra qualche minuto.',
  database_busy: 'Il server è molto occupato. Riprova tra qualche istante.',
  backup_busy: 'È già in corso un backup o un ripristino.',
  backup_failed: 'Operazione di backup non riuscita.',
  update_busy: 'È già in corso un aggiornamento.',
  update_unavailable: "L'aggiornamento dal pannello non è installato su questo server.",
  update_check_failed: 'Controllo delle nuove versioni non riuscito.',
  'email.send_failed': "Invio dell'email non riuscito.",
};

export interface ErrorExtra {
  fields?: Record<string, string>;
  retryAfter?: number;
  /** Technical reason shown to admins only (the SMTP server's answer); never secrets. */
  detail?: string;
}

/** Thrown from handlers and middleware; app.onError turns it into the JSON error envelope. */
export class ApiException extends Error {
  constructor(
    readonly status: ContentfulStatusCode,
    readonly code: AuthErrorCode | HttpErrorCode,
    readonly extra: ErrorExtra = {},
  ) {
    super(code);
    this.name = 'ApiException';
  }
}

export function apiError(code: string, message: string, requestId?: string, extra: ErrorExtra = {}): ApiError {
  return { error: { code, message, ...(requestId ? { requestId } : {}), ...extra } };
}

export function exceptionResponse(c: Context, err: ApiException): Response {
  if (err.extra.retryAfter !== undefined) c.header('Retry-After', String(err.extra.retryAfter));
  const requestId = c.get('requestId') as string | undefined;
  return c.json(apiError(err.code, MESSAGES[err.code], requestId, err.extra), err.status);
}

/** SQLSTATE of a PostgreSQL error, also when drizzle wraps it (DrizzleQueryError.cause). */
export function dbErrorCode(err: unknown): string | undefined {
  let e: unknown = err;
  for (let depth = 0; e && typeof e === 'object' && depth < 3; depth++) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code)) return code;
    e = (e as { cause?: unknown }).cause;
  }
  return undefined;
}
