CREATE SCHEMA "assistant";
--> statement-breakpoint
CREATE TABLE "finance"."owner_draws" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"number" serial NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"occurred_on" date NOT NULL,
	"description" text,
	"payment_method" text,
	"goal_id" uuid,
	"status" text DEFAULT 'active' NOT NULL,
	"void_reason" text,
	"voided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "owner_draws_amount_positive" CHECK ("finance"."owner_draws"."amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "finance"."savings_goals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"number" serial NOT NULL,
	"name" text NOT NULL,
	"target" numeric(14, 2) NOT NULL,
	"deadline" date,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"closed_at" timestamp with time zone,
	CONSTRAINT "savings_goals_target_positive" CHECK ("finance"."savings_goals"."target" > 0)
);
--> statement-breakpoint
CREATE TABLE "finance"."savings_movements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"goal_id" uuid NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"occurred_on" date NOT NULL,
	"note" text,
	"draw_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "savings_movements_amount_nonzero" CHECK ("finance"."savings_movements"."amount" <> 0)
);
--> statement-breakpoint
CREATE TABLE "assistant"."documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"number" serial NOT NULL,
	"chat_id" text NOT NULL,
	"telegram_file_id" text NOT NULL,
	"file_unique_id" text NOT NULL,
	"media" text NOT NULL,
	"mime_type" text,
	"file_name" text,
	"size" bigint,
	"caption" text,
	"filed" boolean DEFAULT false NOT NULL,
	"kind" text,
	"title" text,
	"description" text,
	"tags" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"scope" text DEFAULT 'business' NOT NULL,
	"document_date" date,
	"amount" numeric(14, 2),
	"expires_on" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "documents_scope" CHECK ("assistant"."documents"."scope" in ('business', 'personal'))
);
--> statement-breakpoint
CREATE TABLE "assistant"."memories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"number" serial NOT NULL,
	"scope" text DEFAULT 'business' NOT NULL,
	"text" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"forgotten_at" timestamp with time zone,
	CONSTRAINT "memories_scope" CHECK ("assistant"."memories"."scope" in ('business', 'personal'))
);
--> statement-breakpoint
CREATE TABLE "assistant"."notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"number" serial NOT NULL,
	"kind" text DEFAULT 'task' NOT NULL,
	"scope" text DEFAULT 'business' NOT NULL,
	"text" text NOT NULL,
	"due_on" date,
	"due_time" text,
	"remind_at" timestamp with time zone,
	"reminded_at" timestamp with time zone,
	"recurrence" jsonb,
	"status" text DEFAULT 'open' NOT NULL,
	"done_at" timestamp with time zone,
	"last_done_on" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notes_kind" CHECK ("assistant"."notes"."kind" in ('task', 'note')),
	CONSTRAINT "notes_scope" CHECK ("assistant"."notes"."scope" in ('business', 'personal')),
	CONSTRAINT "notes_status" CHECK ("assistant"."notes"."status" in ('open', 'done', 'cancelled'))
);
--> statement-breakpoint
CREATE INDEX "owner_draws_occurred_on_idx" ON "finance"."owner_draws" USING btree ("occurred_on");--> statement-breakpoint
CREATE INDEX "savings_movements_goal_idx" ON "finance"."savings_movements" USING btree ("goal_id");--> statement-breakpoint
CREATE UNIQUE INDEX "documents_file_unique_uq" ON "assistant"."documents" USING btree ("file_unique_id") WHERE "assistant"."documents"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "notes_open_due_idx" ON "assistant"."notes" USING btree ("due_on") WHERE "assistant"."notes"."status" = 'open';--> statement-breakpoint
CREATE INDEX "notes_remind_idx" ON "assistant"."notes" USING btree ("remind_at") WHERE "assistant"."notes"."status" = 'open' and "assistant"."notes"."remind_at" is not null;