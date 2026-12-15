import type { AuthStep } from '@shared/auth';

export type Role = 'user' | 'admin';

/** What the session middleware resolves for each request (never contains the token or the password hash). */
export interface AuthState {
  sessionId: string;
  user: {
    id: string;
    username: string;
    role: Role;
    mustChangePassword: boolean;
    mustSetup2fa: boolean;
    last2faReminderAt: Date | null;
  };
  session: {
    createdAt: Date;
    absoluteExpiresAt: Date;
    /** Null = partial session (password verified, TOTP pending). */
    mfaVerifiedAt: Date | null;
    elevatedUntil: Date | null;
  };
  totpConfirmed: boolean;
  step: AuthStep;
}
