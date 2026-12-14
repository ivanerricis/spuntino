CREATE TYPE "public"."accent" AS ENUM('arancio', 'pomodoro', 'lampone', 'melanzana', 'mirtillo', 'menta', 'basilico', 'pistacchio', 'zafferano', 'cacao', 'custom');--> statement-breakpoint
CREATE TYPE "public"."backup_dest_kind" AS ENUM('local', 'smb');--> statement-breakpoint
CREATE TYPE "public"."backup_frequency" AS ENUM('daily', 'weekly');--> statement-breakpoint
CREATE TYPE "public"."backup_trigger" AS ENUM('manual', 'scheduled', 'pre_restore', 'pre_update');--> statement-breakpoint
CREATE TYPE "public"."density" AS ENUM('comfortable', 'compact');--> statement-breakpoint
CREATE TYPE "public"."font_pref" AS ENUM('default', 'hyperlegible');--> statement-breakpoint
CREATE TYPE "public"."place_status" AS ENUM('to_visit', 'visited');--> statement-breakpoint
CREATE TYPE "public"."run_status" AS ENUM('running', 'success', 'failed');--> statement-breakpoint
CREATE TYPE "public"."text_size" AS ENUM('sm', 'md', 'lg', 'xl');--> statement-breakpoint
CREATE TYPE "public"."theme_pref" AS ENUM('system', 'light', 'dark');--> statement-breakpoint
CREATE TYPE "public"."user_role" AS ENUM('user', 'admin');--> statement-breakpoint
CREATE TYPE "public"."user_status" AS ENUM('active', 'disabled', 'pending_deletion');--> statement-breakpoint
CREATE TABLE "app_settings" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"map_tile_url" varchar(300) DEFAULT 'https://tile.openstreetmap.org/{z}/{x}/{y}.png' NOT NULL,
	"map_attribution" varchar(300) DEFAULT '© OpenStreetMap contributors' NOT NULL,
	"geocoder_url" varchar(300) DEFAULT 'https://nominatim.openstreetmap.org' NOT NULL,
	"geocoding_enabled" boolean DEFAULT true NOT NULL,
	"update_check_enabled" boolean DEFAULT true NOT NULL,
	"last_update_check_at" timestamp with time zone,
	"latest_release" varchar(20),
	"maintenance_since" timestamp with time zone,
	"maintenance_reason" varchar(30),
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "app_settings_single" CHECK ("app_settings"."id" = 1)
);
--> statement-breakpoint
CREATE TABLE "audit_log" (
	"id" uuid PRIMARY KEY NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"actor_id" uuid,
	"action" varchar(60) NOT NULL,
	"target_type" varchar(30),
	"target_id" varchar(64),
	"ip_prefix" varchar(50),
	"result" varchar(10) DEFAULT 'ok' NOT NULL,
	"metadata" jsonb,
	CONSTRAINT "audit_result" CHECK ("audit_log"."result" IN ('ok', 'denied', 'error'))
);
--> statement-breakpoint
CREATE TABLE "auth_throttle" (
	"key" varchar(200) PRIMARY KEY NOT NULL,
	"failures" integer DEFAULT 0 NOT NULL,
	"window_start" timestamp with time zone DEFAULT now() NOT NULL,
	"locked_until" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "backup_destinations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"kind" "backup_dest_kind" NOT NULL,
	"name" varchar(60) NOT NULL,
	"local_path" varchar(255),
	"smb_host" varchar(255),
	"smb_share" varchar(80),
	"smb_path" varchar(255),
	"smb_domain" varchar(80),
	"smb_username" varchar(120),
	"smb_password_enc" "bytea",
	"enabled" boolean DEFAULT true NOT NULL,
	"last_test_at" timestamp with time zone,
	"last_test_ok" boolean,
	"last_test_error" varchar(40),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "backup_dest_fields" CHECK (("backup_destinations"."kind" = 'local' AND "backup_destinations"."local_path" IS NOT NULL) OR ("backup_destinations"."kind" = 'smb' AND "backup_destinations"."smb_host" IS NOT NULL AND "backup_destinations"."smb_share" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "backup_runs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"trigger" "backup_trigger" NOT NULL,
	"status" "run_status" DEFAULT 'running' NOT NULL,
	"started_by" uuid,
	"destination_id" uuid,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"file_name" varchar(120),
	"size_bytes" bigint,
	"sha256" varchar(64),
	"app_version" varchar(20) NOT NULL,
	"schema_version" varchar(40) NOT NULL,
	"error_code" varchar(30),
	"error_message" varchar(500)
);
--> statement-breakpoint
CREATE TABLE "backup_settings" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"frequency" "backup_frequency" DEFAULT 'daily' NOT NULL,
	"time_local" varchar(5) DEFAULT '03:30' NOT NULL,
	"weekday" smallint,
	"keep_last" smallint DEFAULT 14 NOT NULL,
	"destination_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "backup_settings_single" CHECK ("backup_settings"."id" = 1),
	CONSTRAINT "backup_settings_time" CHECK ("backup_settings"."time_local" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
	CONSTRAINT "backup_settings_weekday" CHECK ("backup_settings"."weekday" IS NULL OR "backup_settings"."weekday" BETWEEN 1 AND 7),
	CONSTRAINT "backup_settings_keep" CHECK ("backup_settings"."keep_last" BETWEEN 1 AND 365)
);
--> statement-breakpoint
CREATE TABLE "categories" (
	"id" uuid PRIMARY KEY NOT NULL,
	"parent_id" uuid,
	"owner_id" uuid,
	"name_key" varchar(80),
	"name" varchar(60),
	"slug" varchar(80) NOT NULL,
	"icon" varchar(40) DEFAULT 'MapPin' NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "categories_named" CHECK ("categories"."name_key" IS NOT NULL OR "categories"."name" IS NOT NULL),
	CONSTRAINT "categories_personal_is_sub" CHECK ("categories"."owner_id" IS NULL OR "categories"."parent_id" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "place_photos" (
	"id" uuid PRIMARY KEY NOT NULL,
	"place_id" uuid NOT NULL,
	"file_key" varchar(80) NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"size_bytes" integer NOT NULL,
	"sort_order" smallint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "places" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"category_id" uuid NOT NULL,
	"name" varchar(120) NOT NULL,
	"name_normalized" varchar(120) NOT NULL,
	"status" "place_status" DEFAULT 'to_visit' NOT NULL,
	"rating" smallint,
	"review" text,
	"visited_on" date,
	"address" varchar(200),
	"city" varchar(100),
	"map_url" varchar(2048),
	"lat" double precision,
	"lng" double precision,
	"search_text" text DEFAULT '' NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "places_rating_by_status" CHECK (("places"."status" = 'visited' AND "places"."rating" IS NOT NULL AND "places"."rating" BETWEEN 1 AND 5) OR ("places"."status" = 'to_visit' AND "places"."rating" IS NULL)),
	CONSTRAINT "places_visited_on_only_if_visited" CHECK ("places"."visited_on" IS NULL OR "places"."status" = 'visited'),
	CONSTRAINT "places_review_len" CHECK (char_length("places"."review") <= 5000),
	CONSTRAINT "places_coords_pair" CHECK (("places"."lat" IS NULL) = ("places"."lng" IS NULL)),
	CONSTRAINT "places_coords_range" CHECK ("places"."lat" IS NULL OR ("places"."lat" BETWEEN -90 AND 90 AND "places"."lng" BETWEEN -180 AND 180))
);
--> statement-breakpoint
CREATE TABLE "recovery_codes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"code_hash" text NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" varchar(64) PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"idle_expires_at" timestamp with time zone NOT NULL,
	"absolute_expires_at" timestamp with time zone NOT NULL,
	"mfa_verified_at" timestamp with time zone,
	"elevated_until" timestamp with time zone,
	"user_agent" varchar(120),
	"ip_prefix" varchar(50)
);
--> statement-breakpoint
CREATE TABLE "totp_credentials" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"secret_enc" "bytea" NOT NULL,
	"confirmed_at" timestamp with time zone,
	"last_used_step" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_achievements" (
	"user_id" uuid NOT NULL,
	"code" varchar(50) NOT NULL,
	"unlocked_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_preferences" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"theme" "theme_pref" DEFAULT 'system' NOT NULL,
	"accent" "accent" DEFAULT 'arancio' NOT NULL,
	"accent_custom" varchar(7),
	"text_size" text_size DEFAULT 'md' NOT NULL,
	"density" "density" DEFAULT 'comfortable' NOT NULL,
	"reduced_motion" boolean DEFAULT false NOT NULL,
	"high_contrast" boolean DEFAULT false NOT NULL,
	"font" "font_pref" DEFAULT 'default' NOT NULL,
	"locale" varchar(5),
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "prefs_custom_hex" CHECK ("user_preferences"."accent_custom" IS NULL OR "user_preferences"."accent_custom" ~ '^#[0-9a-fA-F]{6}$'),
	CONSTRAINT "prefs_custom_iff" CHECK (("user_preferences"."accent" = 'custom') = ("user_preferences"."accent_custom" IS NOT NULL)),
	CONSTRAINT "prefs_locale" CHECK ("user_preferences"."locale" IS NULL OR "user_preferences"."locale" IN ('it', 'en'))
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY NOT NULL,
	"username" varchar(32) NOT NULL,
	"password_hash" text NOT NULL,
	"role" "user_role" DEFAULT 'user' NOT NULL,
	"status" "user_status" DEFAULT 'active' NOT NULL,
	"must_change_password" boolean DEFAULT true NOT NULL,
	"must_setup_2fa" boolean DEFAULT false NOT NULL,
	"password_changed_at" timestamp with time zone,
	"last_login_at" timestamp with time zone,
	"last_2fa_reminder_at" timestamp with time zone,
	"deletion_requested_at" timestamp with time zone,
	"purge_after" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_username_format" CHECK ("users"."username" ~ '^[a-z0-9._-]{3,32}$'),
	CONSTRAINT "users_deletion_consistent" CHECK (("users"."status" = 'pending_deletion') = ("users"."purge_after" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "backup_runs" ADD CONSTRAINT "backup_runs_destination_id_backup_destinations_id_fk" FOREIGN KEY ("destination_id") REFERENCES "public"."backup_destinations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "categories" ADD CONSTRAINT "categories_parent_id_categories_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."categories"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "categories" ADD CONSTRAINT "categories_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "place_photos" ADD CONSTRAINT "place_photos_place_id_places_id_fk" FOREIGN KEY ("place_id") REFERENCES "public"."places"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "places" ADD CONSTRAINT "places_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "places" ADD CONSTRAINT "places_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recovery_codes" ADD CONSTRAINT "recovery_codes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "totp_credentials" ADD CONSTRAINT "totp_credentials_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_achievements" ADD CONSTRAINT "user_achievements_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_preferences" ADD CONSTRAINT "user_preferences_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_at_idx" ON "audit_log" USING btree ("at");--> statement-breakpoint
CREATE INDEX "audit_actor_idx" ON "audit_log" USING btree ("actor_id","at");--> statement-breakpoint
CREATE INDEX "audit_target_idx" ON "audit_log" USING btree ("target_type","target_id");--> statement-breakpoint
CREATE UNIQUE INDEX "backup_dest_name_uq" ON "backup_destinations" USING btree ("name");--> statement-breakpoint
CREATE INDEX "backup_runs_started_idx" ON "backup_runs" USING btree ("started_at");--> statement-breakpoint
CREATE INDEX "backup_runs_dest_idx" ON "backup_runs" USING btree ("destination_id");--> statement-breakpoint
CREATE UNIQUE INDEX "categories_common_slug_uq" ON "categories" USING btree ("slug") WHERE "categories"."owner_id" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "categories_personal_slug_uq" ON "categories" USING btree ("owner_id","slug") WHERE "categories"."owner_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "categories_parent_idx" ON "categories" USING btree ("parent_id");--> statement-breakpoint
CREATE INDEX "place_photos_place_idx" ON "place_photos" USING btree ("place_id");--> statement-breakpoint
CREATE UNIQUE INDEX "place_photos_file_uq" ON "place_photos" USING btree ("file_key");--> statement-breakpoint
CREATE INDEX "places_user_status_idx" ON "places" USING btree ("user_id","status");--> statement-breakpoint
CREATE INDEX "places_user_category_idx" ON "places" USING btree ("user_id","category_id");--> statement-breakpoint
CREATE INDEX "places_user_name_idx" ON "places" USING btree ("user_id","name_normalized");--> statement-breakpoint
CREATE INDEX "places_search_trgm_idx" ON "places" USING gin ("search_text" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "places_trash_idx" ON "places" USING btree ("user_id","deleted_at") WHERE "places"."deleted_at" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "recovery_codes_user_idx" ON "recovery_codes" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "sessions_user_idx" ON "sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "sessions_expiry_idx" ON "sessions" USING btree ("absolute_expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "user_achievements_pk" ON "user_achievements" USING btree ("user_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "users_username_uq" ON "users" USING btree ("username");