import { index, integer, numeric, pgSchema, serial, text, timestamp, uuid } from "drizzle-orm/pg-core";

/** El módulo sales es dueño del schema `sales`. Referencia variantes de inventario solo por id. */
export const salesSchema = pgSchema("sales");

export const sales = salesSchema.table(
  "sales",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    number: serial("number").notNull(),
    paymentMethod: text("payment_method"),
    total: numeric("total", { precision: 14, scale: 2 }).notNull(),
    /** completed | voided */
    status: text("status").notNull().default("completed"),
    note: text("note"),
    voidReason: text("void_reason"),
    voidedAt: timestamp("voided_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("sales_created_at_idx").on(t.createdAt)],
);

export const saleLines = salesSchema.table(
  "sale_lines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    saleId: uuid("sale_id")
      .notNull()
      .references(() => sales.id, { onDelete: "cascade" }),
    variantId: uuid("variant_id").notNull(),
    productId: uuid("product_id").notNull(),
    productName: text("product_name").notNull(),
    variantLabel: text("variant_label").notNull(),
    unit: text("unit").notNull(),
    quantity: numeric("quantity", { precision: 14, scale: 3 }).notNull(),
    unitPrice: numeric("unit_price", { precision: 14, scale: 2 }).notNull(),
    lineTotal: numeric("line_total", { precision: 14, scale: 2 }).notNull(),
    position: integer("position").notNull().default(0),
  },
  (t) => [index("sale_lines_sale_idx").on(t.saleId), index("sale_lines_product_idx").on(t.productId)],
);
