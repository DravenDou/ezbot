CREATE SCHEMA "scheduler";
--> statement-breakpoint
CREATE TABLE "scheduler"."schedules" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"collection" text NOT NULL,
	"namespace" text NOT NULL,
	"name" text NOT NULL,
	"schedule_id" text NOT NULL,
	"expression" jsonb NOT NULL,
	"payload" jsonb NOT NULL,
	"state" text NOT NULL,
	"next_run_at" timestamp with time zone,
	"last_run_at" timestamp with time zone,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "schedules_state" CHECK ("scheduler"."schedules"."state" in ('active', 'inactive', 'completed'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "schedules_name_uq" ON "scheduler"."schedules" USING btree ("collection","namespace","name");--> statement-breakpoint
CREATE UNIQUE INDEX "schedules_schedule_id_uq" ON "scheduler"."schedules" USING btree ("schedule_id");--> statement-breakpoint
CREATE INDEX "schedules_due_idx" ON "scheduler"."schedules" USING btree ("next_run_at") WHERE "scheduler"."schedules"."state" = 'active';