ALTER TABLE "app_settings" DROP COLUMN "update_check_enabled";--> statement-breakpoint
ALTER TABLE "app_settings" DROP COLUMN "last_update_check_at";--> statement-breakpoint
ALTER TABLE "app_settings" DROP COLUMN "latest_release";--> statement-breakpoint
ALTER TABLE "backup_settings" DROP COLUMN "destination_ids";