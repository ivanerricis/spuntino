ALTER TYPE "public"."backup_dest_kind" ADD VALUE 'cloud';--> statement-breakpoint
ALTER TABLE "backup_destinations" DROP CONSTRAINT "backup_dest_fields";--> statement-breakpoint
ALTER TABLE "backup_destinations" ADD COLUMN "cloud_config_enc" "bytea";--> statement-breakpoint
ALTER TABLE "backup_destinations" ADD COLUMN "cloud_backend" varchar(20);--> statement-breakpoint
ALTER TABLE "backup_destinations" ADD COLUMN "cloud_provider" varchar(30);--> statement-breakpoint
ALTER TABLE "backup_destinations" ADD COLUMN "cloud_path" varchar(200);--> statement-breakpoint
ALTER TABLE "backup_destinations" ADD CONSTRAINT "backup_dest_fields" CHECK (("backup_destinations"."kind"::text = 'local' AND "backup_destinations"."local_path" IS NOT NULL) OR ("backup_destinations"."kind"::text = 'smb' AND "backup_destinations"."smb_host" IS NOT NULL AND "backup_destinations"."smb_share" IS NOT NULL) OR ("backup_destinations"."kind"::text = 'cloud' AND "backup_destinations"."cloud_config_enc" IS NOT NULL AND "backup_destinations"."cloud_backend" IS NOT NULL AND "backup_destinations"."cloud_path" IS NOT NULL));