import { z } from 'zod';

/**
 * PUT /api/profile/preferences: the app's own choices (theme, list, bottom bar…), the same on every device of the
 * account. The server only keeps them: small, flat and with a limit. What each one means, and which values are good, is
 * known by the client (src/client/lib/preferences.ts), which checks them again when it reads them.
 */
const value = z.union([z.string().max(64), z.array(z.string().max(32)).max(16)]);
export const storedPreferences = z
  .record(z.string().regex(/^[a-zA-Z]{1,32}$/), value)
  .refine((prefs) => Object.keys(prefs).length <= 40);
export type StoredPreferences = z.infer<typeof storedPreferences>;
