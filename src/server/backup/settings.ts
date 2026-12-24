import { eq } from 'drizzle-orm';
import type { BackupSettingsDto } from '@shared/backup';
import { backupSettings } from '../db/schema';
import type { BackupContext } from './context';

/** True while nobody has touched the schedule or the retention (the column defaults in db/schema). */
export function isDefaultSettings(s: typeof backupSettings.$inferSelect | undefined): boolean {
  return (
    !s || (!s.enabled && s.frequency === 'daily' && s.timeLocal === '03:30' && s.weekday === null && s.keepLast === 7)
  );
}

// ─── Settings & overview ───────────────────────────────────────────────────
export async function loadSettings(ctx: BackupContext): Promise<BackupSettingsDto & { updatedAt: Date }> {
  let [row] = await ctx.deps.db.select().from(backupSettings).where(eq(backupSettings.id, 1));
  if (!row) {
    [row] = await ctx.deps.db.insert(backupSettings).values({ id: 1 }).onConflictDoNothing().returning();
    if (!row) [row] = await ctx.deps.db.select().from(backupSettings).where(eq(backupSettings.id, 1));
  }
  const r = row!;
  return {
    enabled: r.enabled,
    frequency: r.frequency,
    timeLocal: r.timeLocal,
    weekday: r.weekday,
    keepLast: r.keepLast,
    updatedAt: r.updatedAt,
  };
}

export async function saveSettings(ctx: BackupContext, s: BackupSettingsDto): Promise<void> {
  await loadSettings(ctx);
  await ctx.deps.db
    .update(backupSettings)
    .set({ ...s, weekday: s.frequency === 'weekly' ? s.weekday : null, updatedAt: ctx.now() })
    .where(eq(backupSettings.id, 1));
}
