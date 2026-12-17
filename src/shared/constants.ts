/** Values shared by client and server. Keep this file free of runtime dependencies. */
export const APP_NAME = 'Spuntino';

export const SUPPORTED_LOCALES = ['it', 'en'] as const;
export type Locale = (typeof SUPPORTED_LOCALES)[number];
export const DEFAULT_LOCALE: Locale = 'it';

/** Header carrying the server version on every API response (used by the PWA update check). */
export const VERSION_HEADER = 'X-App-Version';
/** Present ("running") while an update is asked for or running: the server will be away for a few minutes. */
export const UPDATE_HEADER = 'X-App-Update';
/** Header carrying the request id, quoted to users in error toasts. */
export const REQUEST_ID_HEADER = 'X-Request-Id';
