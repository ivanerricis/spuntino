-- Update from the admin panel: schedule and bookkeeping (single row, created on first read).
CREATE TABLE "update_settings" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"frequency" "backup_frequency" DEFAULT 'weekly' NOT NULL,
	"time_local" varchar(5) DEFAULT '04:30' NOT NULL,
	"weekday" smallint DEFAULT 7,
	"last_scheduled_at" timestamp with time zone,
	"last_requested_at" timestamp with time zone,
	"last_requested_by" uuid,
	"last_reported_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "update_settings_single" CHECK ("update_settings"."id" = 1),
	CONSTRAINT "update_settings_time" CHECK ("update_settings"."time_local" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
	CONSTRAINT "update_settings_weekday" CHECK ("update_settings"."weekday" IS NULL OR "update_settings"."weekday" BETWEEN 1 AND 7)
);
