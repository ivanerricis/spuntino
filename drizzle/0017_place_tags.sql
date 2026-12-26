ALTER TABLE "places" ADD COLUMN "tags" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "places" ADD CONSTRAINT "places_tags_max" CHECK (cardinality("places"."tags") <= 10);