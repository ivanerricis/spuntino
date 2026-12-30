import { useQuery, type QueryClient } from '@tanstack/react-query';
import type {
  AccountLocale,
  AddEmailRequest,
  AddEmailResponse,
  ForgotPasswordRequest,
  PublicAuthConfig,
  ResetPasswordRequest,
  VerifyEmailRequest,
  AuthStateResponse,
  ChangePasswordRequest,
  LoginRequest,
  Me,
  RecoveryCodesResponse,
  ReauthRequest,
  SessionsResponse,
  TotpSetupResponse,
  TwoFactorRequest,
} from '@shared/auth';
import type { TFunction } from 'i18next';
import { ApiRequestError, apiFetch, apiSend } from './api';
import { forgetCopy, FROM_COPY, noteUser, withCopy } from './offline';
import { accountPreferences, forgetRatingImage, getPreferences } from './preferences';

export const ME_KEY = ['auth', 'me'] as const;
export const SESSIONS_KEY = ['auth', 'sessions'] as const;
export const AUTH_CONFIG_KEY = ['auth', 'config'] as const;

/**
 * GET /me: null when signed out (401 is a state, not an error). A session that ended by itself leaves the same
 * clean cache as "Esci": only when there was a user, so the first load and the sign-in screen keep theirs.
 */
export async function fetchMe(qc: QueryClient): Promise<Me | null> {
  const live = qc.getQueryData<Me | null>(ME_KEY);
  try {
    return await withCopy(
      async (init) => {
        const me = await apiFetch<Me>('/api/auth/me', init);
        noteUser(me.id);
        return me;
      },
      ({ me }) => {
        if (live) return live;
        // The choices of the device are at least as recent as the ones in the copy, and must not be undone by it.
        return me.preferences ? { ...me, preferences: accountPreferences(getPreferences()) } : me;
      },
    );
  } catch (err) {
    if (err instanceof ApiRequestError && err.status === 401) {
      // Here, not in an effect: it runs before the gate renders the sign-in screen and its own queries.
      if (live) signedOut(qc);
      // Also when the session ended while the app was closed, so nothing was in the cache.
      else {
        forgetRatingImage();
        void forgetCopy();
      }
      return null;
    }
    throw err;
  }
}

export function useMe() {
  return useQuery({
    queryKey: ME_KEY,
    queryFn: ({ client }) => fetchMe(client),
    staleTime: 60_000,
    retry: 1,
    ...FROM_COPY,
  });
}

export const authApi = {
  /** Public: what the sign-in screen may offer. */
  config: () => apiFetch<PublicAuthConfig>('/api/auth/config'),
  addEmail: (body: AddEmailRequest) => apiSend<AddEmailResponse>('POST', '/api/auth/email', body),
  resendEmail: () => apiSend<AddEmailResponse>('POST', '/api/auth/email/resend'),
  verifyEmail: (body: VerifyEmailRequest) => apiSend<{ ok: true; me?: Me }>('POST', '/api/auth/verify-email', body),
  forgotPassword: (body: ForgotPasswordRequest) => apiSend<{ ok: true }>('POST', '/api/auth/forgot-password', body),
  resetPassword: (body: ResetPasswordRequest) => apiSend<{ ok: true }>('POST', '/api/auth/reset-password', body),
  login: (body: LoginRequest) => apiSend<AuthStateResponse>('POST', '/api/auth/login', body),
  twoFactor: (body: TwoFactorRequest) => apiSend<AuthStateResponse>('POST', '/api/auth/2fa', body),
  changePassword: (body: ChangePasswordRequest) => apiSend<AuthStateResponse>('POST', '/api/auth/password', body),
  setLocale: (locale: AccountLocale) => apiSend<void>('PUT', '/api/auth/locale', { locale }),
  setup2fa: () => apiSend<TotpSetupResponse>('POST', '/api/auth/2fa/setup'),
  confirm2fa: (code: string) => apiSend<RecoveryCodesResponse>('POST', '/api/auth/2fa/confirm', { code }),
  disable2fa: () => apiSend<void>('POST', '/api/auth/2fa/disable'),
  replace2fa: () => apiSend<void>('POST', '/api/auth/2fa/replace'),
  regenerateCodes: () => apiSend<RecoveryCodesResponse>('POST', '/api/auth/2fa/recovery-codes'),
  reauth: (body: ReauthRequest) => apiSend<Me>('POST', '/api/auth/reauth', body),
  logout: () => apiSend<void>('POST', '/api/auth/logout'),
  logoutOthers: () => apiSend<void>('POST', '/api/auth/logout-others'),
  sessions: () => apiFetch<SessionsResponse>('/api/auth/sessions'),
  revokeSession: (id: string) => apiSend<void>('DELETE', `/api/auth/sessions/${encodeURIComponent(id)}`),
};

/** Puts a fresh auth state into the cache, so the gate moves to the next step without a refetch. */
export function applyAuthState(qc: QueryClient, res: AuthStateResponse) {
  if (res.me) qc.setQueryData(ME_KEY, res.me);
  else void qc.invalidateQueries({ queryKey: ME_KEY });
}

/** After logout or an expired session: drop EVERY cached query, so no data survives for the next user. */
export function signedOut(qc: QueryClient) {
  // Not qc.clear(): that would also detach the gate from the "me" query and leave the app on screen.
  qc.setQueryData(ME_KEY, null);
  qc.removeQueries({ predicate: (q) => !(q.queryKey[0] === ME_KEY[0] && q.queryKey[1] === ME_KEY[1]) });
  qc.getMutationCache().clear();
  forgetRatingImage();
  void forgetCopy();
}

/** Reacts to auth errors from any call: expired session → login, wrong step → re-read /me. */
export function handleAuthError(qc: QueryClient, err: unknown): boolean {
  if (!(err instanceof ApiRequestError)) return false;
  if (err.status === 401 && err.code !== 'auth.invalid_code' && err.code !== 'auth.invalid_credentials') {
    signedOut(qc);
    return true;
  }
  if (err.code === 'auth.step_required') {
    void qc.invalidateQueries({ queryKey: ME_KEY });
    return true;
  }
  return false;
}

/** i18n key of an API error code: auth.invalid_code → auth.errors.invalid_code. */
export function errorText(t: TFunction, err: unknown): string {
  if (err instanceof TypeError) return t('auth.ui.networkError'); // fetch could not reach the server
  if (err instanceof ApiRequestError) {
    if (err.status === 429) {
      const minutes = err.retryAfter ? Math.max(1, Math.ceil(err.retryAfter / 60)) : undefined;
      return minutes ? t('auth.ui.retryIn', { count: minutes }) : t('auth.errors.too_many_attempts');
    }
    // auth.* codes live under auth.errors, the others (places, photos, categories…) under apiErrors.
    const key = err.code.startsWith('auth.') ? `auth.errors.${err.code.slice(5)}` : `apiErrors.${err.code}`;
    return t(key, { defaultValue: statusText(t, err) });
  }
  return t('auth.ui.genericError');
}

/** What can be said of an answer whose code has no text of its own: a fault of the server, or one from the proxy. */
function statusText(t: TFunction, { status, requestId }: ApiRequestError): string {
  if (status === 413) return t('apiErrors.payload_too_large');
  if (status >= 502 && status <= 504) return t('auth.ui.serverSilent', { status });
  // The first part is enough to find the line in the server's log.
  if (status >= 500) {
    return requestId ? t('auth.ui.serverErrorId', { id: requestId.slice(0, 8) }) : t('auth.ui.serverError');
  }
  return t('auth.ui.requestError', { status });
}

/** Field error from a validation response, translated (keys are auth.errors.*). */
export function fieldError(t: TFunction, err: unknown, field: string): string | undefined {
  if (err instanceof ApiRequestError && err.fields[field]) return t(err.fields[field]);
  return undefined;
}
