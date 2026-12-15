import type { AuthState } from '../auth/types';

/** Hono environment shared by every route: request id from the middleware, auth state from the session middleware. */
export type AppEnv = { Variables: { requestId: string; auth: AuthState | null } };
