CREATE TABLE "finance"."recurring_transactions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"number" serial NOT NULL,
	"kind" text DEFAULT 'expense' NOT NULL,
	"category_id" uuid NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"description" text NOT NULL,
	"payment_method" text,
	"frequency" text DEFAULT 'monthly' NOT NULL,
	"day_of_month" integer,
	"next_on" date NOT NULL,
	"last_run_on" date,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"cancelled_at" timestamp with time zone,
	CONSTRAINT "recurring_amount_positive" CHECK ("finance"."recurring_transactions"."amount" > 0),
	CONSTRAINT "recurring_day_of_month" CHECK ("finance"."recurring_transactions"."day_of_month" is null or "finance"."recurring_transactions"."day_of_month" between 1 and 31)
);
--> statement-breakpoint
CREATE INDEX "recurring_next_on_idx" ON "finance"."recurring_transactions" USING btree ("next_on") WHERE "finance"."recurring_transactions"."active";