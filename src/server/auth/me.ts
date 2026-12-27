import { eq } from 'drizzle-orm';
import type { Me } from '../../shared/auth';
import { userPreferences, users } from '../db/schema';
import type { Database } from '../db/client';
import { avatarDto } from '../profile/avatar';
import { REMINDER_INTERVAL_MS } from './constants';
import { countUnusedRecoveryCodes } from './recovery-codes';
import type { AuthState } from './types';

/** The signed-in user as the client sees it. `reminder`: GET /me and the login may show the 2FA reminder. */
export async function buildMe(
  db: Database,
  state: AuthState,
  opts: { now: Date; reminder: boolean; emailEnabled: boolean },
): Promise<Me> {
  const t = opts.now;
  const { user } = state;
  let show2faReminder = false;
  if (
    opts.reminder &&
    state.step === 'done' &&
    user.role === 'user' &&
    !state.totpConfirmed &&
    (!user.last2faReminderAt || t.getTime() - user.last2faReminderAt.getTime() > REMINDER_INTERVAL_MS)
  ) {
    show2faReminder = true;
    await db.update(users).set({ last2faReminderAt: t }).where(eq(users.id, user.id));
  }
  const until = state.session.elevatedUntil;
  const [[prefs], [profile]] = await Promise.all([
    db
      .select({ locale: userPreferences.locale, app: userPreferences.app })
      .from(userPreferences)
      .where(eq(userPreferences.userId, user.id)),
    db
      .select({
        displayName: users.displayName,
        avatarKind: users.avatarKind,
        avatarKey: users.avatarKey,
        email: users.email,
        emailVerifiedAt: users.emailVerifiedAt,
        pendingEmail: users.pendingEmail,
      })
      .from(users)
      .where(eq(users.id, user.id)),
  ]);
  const locale = prefs?.locale === 'it' || prefs?.locale === 'en' ? prefs.locale : null;
  return {
    id: user.id,
    username: user.username,
    role: user.role,
    twoFactorEnabled: state.totpConfirmed,
    // Not before the second factor: who only knows the password learns nothing about it.
    ...(state.totpConfirmed && state.step !== 'totp'
      ? { recoveryCodesLeft: await countUnusedRecoveryCodes(db, user.id) }
      : {}),
    show2faReminder,
    elevatedUntil: until && until > t ? until.toISOString() : null,
    locale,
    preferences: prefs?.app ?? null,
    step: state.step,
    displayName: profile?.displayName ?? null,
    avatar: avatarDto(profile?.avatarKind ?? 'initials', profile?.avatarKey ?? null),
    email: profile?.email ?? null,
    emailVerified: profile?.emailVerifiedAt != null,
    pendingEmail: profile?.pendingEmail ?? null,
    emailEnabled: opts.emailEnabled,
  };
}
