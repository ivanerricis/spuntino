CREATE TABLE "place_visits" (
	"id" uuid PRIMARY KEY NOT NULL,
	"place_id" uuid NOT NULL,
	"visited_on" date,
	"rating" smallint NOT NULL,
	"review" text,
	"spent_cents" integer,
	"currency" varchar(3),
	"receipt_key" varchar(80),
	"receipt_width" integer,
	"receipt_height" integer,
	"receipt_size" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "place_visits_rating_range" CHECK ("place_visits"."rating" BETWEEN 1 AND 10),
	CONSTRAINT "place_visits_review_len" CHECK (char_length("place_visits"."review") <= 5000),
	CONSTRAINT "place_visits_spent_nonneg" CHECK ("place_visits"."spent_cents" IS NULL OR "place_visits"."spent_cents" >= 0),
	CONSTRAINT "place_visits_currency_fmt" CHECK ("place_visits"."currency" IS NULL OR "place_visits"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "place_visits_spent_currency" CHECK (("place_visits"."spent_cents" IS NULL) = ("place_visits"."currency" IS NULL)),
	CONSTRAINT "place_visits_receipt_all_or_none" CHECK (("place_visits"."receipt_key" IS NULL AND "place_visits"."receipt_width" IS NULL AND "place_visits"."receipt_height" IS NULL AND "place_visits"."receipt_size" IS NULL) OR ("place_visits"."receipt_key" IS NOT NULL AND "place_visits"."receipt_width" IS NOT NULL AND "place_visits"."receipt_height" IS NOT NULL AND "place_visits"."receipt_size" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "place_visits" ADD CONSTRAINT "place_visits_place_id_places_id_fk" FOREIGN KEY ("place_id") REFERENCES "public"."places"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "place_visits_receipt_uq" ON "place_visits" USING btree ("receipt_key");--> statement-breakpoint
CREATE INDEX "place_visits_place_idx" ON "place_visits" USING btree ("place_id","visited_on" desc);--> statement-breakpoint
ALTER TABLE "place_photos" ADD COLUMN "visit_id" uuid;--> statement-breakpoint
ALTER TABLE "place_photos" ADD CONSTRAINT "place_photos_visit_id_place_visits_id_fk" FOREIGN KEY ("visit_id") REFERENCES "public"."place_visits"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "place_photos_visit_idx" ON "place_photos" USING btree ("visit_id");--> statement-breakpoint
-- places: the old rating CHECK (1-5) goes before the data is converted to half stars; review becomes notes.
ALTER TABLE "places" DROP CONSTRAINT "places_rating_by_status";--> statement-breakpoint
ALTER TABLE "places" DROP CONSTRAINT "places_review_len";--> statement-breakpoint
ALTER TABLE "places" RENAME COLUMN "review" TO "notes";--> statement-breakpoint
ALTER TABLE "places" ADD COLUMN "visit_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
-- Data: every visited place (trashed ones too) becomes a place with exactly one visit. UUIDv4 ids are fine here.
INSERT INTO "place_visits" ("id", "place_id", "visited_on", "rating", "review", "created_at", "updated_at")
SELECT gen_random_uuid(), "id", "visited_on", "rating" * 2, "notes", "updated_at", "updated_at"
FROM "places" WHERE "status" = 'visited';--> statement-breakpoint
-- Photos of a visited place now belong to its (only) visit.
UPDATE "place_photos" SET "visit_id" = v."id" FROM "place_visits" v WHERE v."place_id" = "place_photos"."place_id";--> statement-breakpoint
-- The review moved to the visit; the average of one visit is its own rating; to-visit places keep theirs as notes.
UPDATE "places" SET "rating" = "rating" * 2, "visit_count" = 1, "notes" = NULL WHERE "status" = 'visited';--> statement-breakpoint
ALTER TABLE "places" ADD CONSTRAINT "places_notes_len" CHECK (char_length("places"."notes") <= 5000);--> statement-breakpoint
ALTER TABLE "places" ADD CONSTRAINT "places_visit_count_status" CHECK (("places"."status" = 'visited') = ("places"."visit_count" > 0));--> statement-breakpoint
ALTER TABLE "places" ADD CONSTRAINT "places_rating_by_status" CHECK (("places"."status" = 'visited' AND "places"."rating" IS NOT NULL AND "places"."rating" BETWEEN 1 AND 10) OR ("places"."status" = 'to_visit' AND "places"."rating" IS NULL));
