ALTER TABLE "setup"."categories" ADD COLUMN "seq" serial NOT NULL;--> statement-breakpoint
ALTER TABLE "inventory"."variants" ADD COLUMN "seq" serial NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "products_name_active_uq" ON "inventory"."products" USING btree (lower("name")) WHERE "inventory"."products"."archived" = false;