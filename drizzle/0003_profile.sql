-- Optional profile fields and avatar (docs/analisi.md §22.9), English name for admin-created categories.
CREATE TYPE "public"."avatar_kind" AS ENUM('initials', 'illustration', 'photo');--> statement-breakpoint
ALTER TABLE "categories" ADD COLUMN "name_en" varchar(60);--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "display_name" varchar(40);--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "first_name" varchar(60);--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "last_name" varchar(60);--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "home_city" varchar(100);--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "avatar_kind" "avatar_kind" DEFAULT 'initials' NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "avatar_key" varchar(80);--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_avatar_key" CHECK (("users"."avatar_kind" = 'initials') = ("users"."avatar_key" IS NULL));