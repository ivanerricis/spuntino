ALTER TABLE "users" ADD COLUMN "temporary_password_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "storage_limit_mb" integer;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_storage_limit" CHECK ("users"."storage_limit_mb" > 0);