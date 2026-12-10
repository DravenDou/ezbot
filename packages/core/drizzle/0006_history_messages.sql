CREATE SCHEMA "history";
--> statement-breakpoint
CREATE TABLE "history"."messages" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"chat_id" text NOT NULL,
	"ref" text NOT NULL,
	"role" text NOT NULL,
	"text" text NOT NULL,
	"search" "tsvector" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "messages_role" CHECK ("history"."messages"."role" in ('owner', 'bot'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "messages_ref_uq" ON "history"."messages" USING btree ("chat_id","ref");--> statement-breakpoint
CREATE INDEX "messages_search_idx" ON "history"."messages" USING gin ("search");--> statement-breakpoint
CREATE INDEX "messages_trgm_idx" ON "history"."messages" USING gin (translate(lower("text"), 'áéíóúüñàèìòùç', 'aeiouunaeiouc') gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "messages_created_idx" ON "history"."messages" USING btree ("created_at");