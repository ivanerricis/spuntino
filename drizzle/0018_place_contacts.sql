ALTER TABLE "overture_places" ADD COLUMN "phone" text;--> statement-breakpoint
ALTER TABLE "overture_places" ADD COLUMN "website" text;--> statement-breakpoint
ALTER TABLE "overture_regions" ADD COLUMN "contacts_checked" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "places" ADD COLUMN "phone" varchar(40);--> statement-breakpoint
ALTER TABLE "places" ADD COLUMN "website" varchar(2048);