CREATE TABLE "overture_places" (
	"id" text PRIMARY KEY NOT NULL,
	"region" text NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"cuisine" text,
	"lat" double precision NOT NULL,
	"lng" double precision NOT NULL,
	"address" text,
	"city" text,
	"postcode" text,
	"search_text" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "overture_regions" (
	"region" text PRIMARY KEY NOT NULL,
	"release" text,
	"count" integer DEFAULT 0 NOT NULL,
	"imported_at" timestamp with time zone,
	"status" text DEFAULT 'pending' NOT NULL,
	"error_code" text,
	CONSTRAINT "overture_regions_status" CHECK ("overture_regions"."status" IN ('pending', 'importing', 'ok', 'failed'))
);
--> statement-breakpoint
ALTER TABLE "app_settings" ADD COLUMN "overture_latest_release" varchar(20);--> statement-breakpoint
ALTER TABLE "app_settings" ADD COLUMN "overture_checked_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "overture_places_search_trgm_idx" ON "overture_places" USING gin ("search_text" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "overture_places_region_idx" ON "overture_places" USING btree ("region");