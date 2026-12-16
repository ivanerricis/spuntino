-- Copies of each backup on the SMB/NAS destinations (phase 6b): status, verification by read-back, attempts.
CREATE TABLE "backup_copies" (
	"id" uuid PRIMARY KEY NOT NULL,
	"run_id" uuid NOT NULL,
	"destination_id" uuid NOT NULL,
	"status" "run_status" DEFAULT 'running' NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"verified_at" timestamp with time zone,
	"attempts" smallint DEFAULT 0 NOT NULL,
	"error_code" varchar(30)
);
--> statement-breakpoint
ALTER TABLE "backup_copies" ADD CONSTRAINT "backup_copies_run_id_backup_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."backup_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "backup_copies" ADD CONSTRAINT "backup_copies_destination_id_backup_destinations_id_fk" FOREIGN KEY ("destination_id") REFERENCES "public"."backup_destinations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "backup_copies_run_dest_uq" ON "backup_copies" USING btree ("run_id","destination_id");--> statement-breakpoint
CREATE INDEX "backup_copies_dest_idx" ON "backup_copies" USING btree ("destination_id");