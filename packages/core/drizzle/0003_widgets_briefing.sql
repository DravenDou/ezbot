CREATE TABLE "setup"."widgets" (
	"chat_id" text NOT NULL,
	"message_id" text NOT NULL,
	"kind" text NOT NULL,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "widgets_chat_id_message_id_pk" PRIMARY KEY("chat_id","message_id")
);
--> statement-breakpoint
ALTER TABLE "setup"."business" ADD COLUMN "briefing_hour" integer DEFAULT 8 NOT NULL;--> statement-breakpoint
ALTER TABLE "setup"."business" ADD COLUMN "last_briefing_on" date;--> statement-breakpoint
ALTER TABLE "setup"."business" ADD CONSTRAINT "business_briefing_hour" CHECK ("setup"."business"."briefing_hour" between 0 and 23);