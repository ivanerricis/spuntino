CREATE TABLE "list_invites" (
	"id" uuid PRIMARY KEY NOT NULL,
	"list_id" uuid NOT NULL,
	"username" varchar(32) NOT NULL,
	"user_id" uuid,
	"refused_at" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "list_members" (
	"list_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"share_opinions" boolean DEFAULT false NOT NULL,
	"last_seen_at" timestamp with time zone NOT NULL,
	"joined_at" timestamp with time zone NOT NULL,
	CONSTRAINT "list_members_list_id_user_id_pk" PRIMARY KEY("list_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "list_place_links" (
	"list_place_id" uuid NOT NULL,
	"list_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"place_id" uuid NOT NULL,
	CONSTRAINT "list_place_links_list_place_id_user_id_pk" PRIMARY KEY("list_place_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "list_places" (
	"id" uuid PRIMARY KEY NOT NULL,
	"list_id" uuid NOT NULL,
	"category_id" uuid NOT NULL,
	"name" varchar(120) NOT NULL,
	"name_normalized" varchar(120) NOT NULL,
	"address" varchar(200),
	"city" varchar(100),
	"map_url" varchar(2048),
	"phone" varchar(40),
	"website" varchar(2048),
	"lat" double precision,
	"lng" double precision,
	"added_by" uuid,
	"removed_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "list_places_id_list_uq" UNIQUE("id","list_id"),
	CONSTRAINT "list_places_coords_pair" CHECK (("list_places"."lat" IS NULL) = ("list_places"."lng" IS NULL)),
	CONSTRAINT "list_places_coords_range" CHECK ("list_places"."lat" IS NULL OR ("list_places"."lat" BETWEEN -90 AND 90 AND "list_places"."lng" BETWEEN -180 AND 180))
);
--> statement-breakpoint
CREATE TABLE "lists" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" varchar(60) NOT NULL,
	"owner_id" uuid NOT NULL,
	"invite_hash" varchar(64),
	"invite_box" "bytea",
	"invite_expires_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "lists_invite_all_or_none" CHECK (("lists"."invite_hash" IS NULL) = ("lists"."invite_box" IS NULL) AND ("lists"."invite_hash" IS NULL) = ("lists"."invite_expires_at" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "list_invites" ADD CONSTRAINT "list_invites_list_id_lists_id_fk" FOREIGN KEY ("list_id") REFERENCES "public"."lists"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "list_invites" ADD CONSTRAINT "list_invites_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "list_members" ADD CONSTRAINT "list_members_list_id_lists_id_fk" FOREIGN KEY ("list_id") REFERENCES "public"."lists"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "list_members" ADD CONSTRAINT "list_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "list_place_links" ADD CONSTRAINT "list_place_links_place_id_places_id_fk" FOREIGN KEY ("place_id") REFERENCES "public"."places"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "list_place_links" ADD CONSTRAINT "list_place_links_row_fk" FOREIGN KEY ("list_place_id","list_id") REFERENCES "public"."list_places"("id","list_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "list_place_links" ADD CONSTRAINT "list_place_links_member_fk" FOREIGN KEY ("list_id","user_id") REFERENCES "public"."list_members"("list_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "list_places" ADD CONSTRAINT "list_places_list_id_lists_id_fk" FOREIGN KEY ("list_id") REFERENCES "public"."lists"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "list_places" ADD CONSTRAINT "list_places_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "list_places" ADD CONSTRAINT "list_places_added_by_users_id_fk" FOREIGN KEY ("added_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lists" ADD CONSTRAINT "lists_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "list_invites_list_username_uq" ON "list_invites" USING btree ("list_id","username");--> statement-breakpoint
CREATE INDEX "list_invites_user_idx" ON "list_invites" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "list_invites_expiry_idx" ON "list_invites" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "list_members_user_idx" ON "list_members" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "list_place_links_place_uq" ON "list_place_links" USING btree ("list_id","place_id");--> statement-breakpoint
CREATE INDEX "list_place_links_member_idx" ON "list_place_links" USING btree ("list_id","user_id");--> statement-breakpoint
CREATE INDEX "list_place_links_own_idx" ON "list_place_links" USING btree ("place_id");--> statement-breakpoint
CREATE INDEX "list_places_list_name_idx" ON "list_places" USING btree ("list_id","name_normalized");--> statement-breakpoint
CREATE INDEX "list_places_category_idx" ON "list_places" USING btree ("category_id");--> statement-breakpoint
CREATE INDEX "lists_owner_idx" ON "lists" USING btree ("owner_id");--> statement-breakpoint
CREATE UNIQUE INDEX "lists_invite_hash_uq" ON "lists" USING btree ("invite_hash");