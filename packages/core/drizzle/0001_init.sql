CREATE SCHEMA "setup";
--> statement-breakpoint
CREATE SCHEMA "inventory";
--> statement-breakpoint
CREATE SCHEMA "sales";
--> statement-breakpoint
CREATE SCHEMA "finance";
--> statement-breakpoint
CREATE SCHEMA "activity";
--> statement-breakpoint
CREATE TABLE "setup"."business" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"name" text,
	"type" text NOT NULL,
	"locale" text NOT NULL,
	"currency" text NOT NULL,
	"timezone" text NOT NULL,
	"modules" text[] NOT NULL,
	"finance_profile" text,
	"units" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"payment_methods" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"daily_summary_hour" integer DEFAULT 21 NOT NULL,
	"owner_chat_id" text,
	"last_summary_on" date,
	"configured_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "business_singleton" CHECK ("setup"."business"."id" = 1),
	CONSTRAINT "business_summary_hour" CHECK ("setup"."business"."daily_summary_hour" between 0 and 23)
);
--> statement-breakpoint
CREATE TABLE "setup"."categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"module" text NOT NULL,
	"key" text,
	"name" text NOT NULL,
	"default_min_stock" numeric(14, 3),
	"variant_options" jsonb,
	"origin" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "setup"."field_definitions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"entity" text NOT NULL,
	"key" text NOT NULL,
	"label" text NOT NULL,
	"type" text NOT NULL,
	"options" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"suggestions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"required" boolean DEFAULT false NOT NULL,
	"origin" text NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "inventory"."products" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"category_id" uuid NOT NULL,
	"unit" text NOT NULL,
	"attributes" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"archived" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "inventory"."purchase_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"purchase_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"product_name" text NOT NULL,
	"variant_label" text NOT NULL,
	"quantity" numeric(14, 3) NOT NULL,
	"unit_cost" numeric(14, 2) NOT NULL,
	"line_total" numeric(14, 2) NOT NULL,
	"position" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "inventory"."purchases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"number" serial NOT NULL,
	"supplier" text,
	"invoice_number" text,
	"occurred_on" date NOT NULL,
	"payment_method" text,
	"total" numeric(14, 2) NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"void_reason" text,
	"voided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "inventory"."stock_movements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"variant_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"quantity" numeric(14, 3) NOT NULL,
	"stock_after" numeric(14, 3) NOT NULL,
	"ref_type" text,
	"ref_id" uuid,
	"reverses_id" uuid,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "inventory"."variants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product_id" uuid NOT NULL,
	"sku" text NOT NULL,
	"options" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"label" text NOT NULL,
	"stock" numeric(14, 3) DEFAULT '0' NOT NULL,
	"min_stock" numeric(14, 3),
	"cost" numeric(14, 2),
	"price" numeric(14, 2),
	"low_stock_alerted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "variants_stock_non_negative" CHECK ("inventory"."variants"."stock" >= 0)
);
--> statement-breakpoint
CREATE TABLE "sales"."sale_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"sale_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"product_name" text NOT NULL,
	"variant_label" text NOT NULL,
	"unit" text NOT NULL,
	"quantity" numeric(14, 3) NOT NULL,
	"unit_price" numeric(14, 2) NOT NULL,
	"line_total" numeric(14, 2) NOT NULL,
	"position" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sales"."sales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"number" serial NOT NULL,
	"payment_method" text,
	"total" numeric(14, 2) NOT NULL,
	"status" text DEFAULT 'completed' NOT NULL,
	"note" text,
	"void_reason" text,
	"voided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "finance"."transactions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"number" serial NOT NULL,
	"kind" text NOT NULL,
	"category_id" uuid NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"occurred_on" date NOT NULL,
	"description" text,
	"payment_method" text,
	"attributes" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"source" text DEFAULT 'manual' NOT NULL,
	"source_id" uuid,
	"status" text DEFAULT 'active' NOT NULL,
	"void_reason" text,
	"voided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "transactions_amount_positive" CHECK ("finance"."transactions"."amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "activity"."activity_log" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"type" text NOT NULL,
	"data" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "inventory"."purchase_lines" ADD CONSTRAINT "purchase_lines_purchase_id_purchases_id_fk" FOREIGN KEY ("purchase_id") REFERENCES "inventory"."purchases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory"."purchase_lines" ADD CONSTRAINT "purchase_lines_variant_id_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "inventory"."variants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory"."stock_movements" ADD CONSTRAINT "stock_movements_variant_id_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "inventory"."variants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory"."variants" ADD CONSTRAINT "variants_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "inventory"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales"."sale_lines" ADD CONSTRAINT "sale_lines_sale_id_sales_id_fk" FOREIGN KEY ("sale_id") REFERENCES "sales"."sales"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "categories_module_name_uq" ON "setup"."categories" USING btree ("module",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "categories_module_key_uq" ON "setup"."categories" USING btree ("module","key");--> statement-breakpoint
CREATE UNIQUE INDEX "field_definitions_entity_key_uq" ON "setup"."field_definitions" USING btree ("entity","key");--> statement-breakpoint
CREATE INDEX "products_name_trgm_idx" ON "inventory"."products" USING gin ("name" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "products_category_idx" ON "inventory"."products" USING btree ("category_id");--> statement-breakpoint
CREATE INDEX "stock_movements_variant_idx" ON "inventory"."stock_movements" USING btree ("variant_id");--> statement-breakpoint
CREATE INDEX "stock_movements_ref_idx" ON "inventory"."stock_movements" USING btree ("ref_type","ref_id");--> statement-breakpoint
CREATE UNIQUE INDEX "variants_sku_uq" ON "inventory"."variants" USING btree ("sku");--> statement-breakpoint
CREATE UNIQUE INDEX "variants_product_label_uq" ON "inventory"."variants" USING btree ("product_id",lower("label"));--> statement-breakpoint
CREATE INDEX "sale_lines_sale_idx" ON "sales"."sale_lines" USING btree ("sale_id");--> statement-breakpoint
CREATE INDEX "sale_lines_product_idx" ON "sales"."sale_lines" USING btree ("product_id");--> statement-breakpoint
CREATE INDEX "sales_created_at_idx" ON "sales"."sales" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "transactions_occurred_on_idx" ON "finance"."transactions" USING btree ("occurred_on");--> statement-breakpoint
CREATE INDEX "transactions_source_idx" ON "finance"."transactions" USING btree ("source","source_id");--> statement-breakpoint
CREATE INDEX "activity_log_created_at_idx" ON "activity"."activity_log" USING btree ("created_at");