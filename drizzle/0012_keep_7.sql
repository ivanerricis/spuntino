ALTER TABLE "backup_settings" ALTER COLUMN "keep_last" SET DEFAULT 7;--> statement-breakpoint
-- 14 was the default until 1.2: servers that never changed it move to the new default.
UPDATE "backup_settings" SET "keep_last" = 7 WHERE "keep_last" = 14;
