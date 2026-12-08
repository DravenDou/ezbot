import { sql } from "drizzle-orm";
import { boolean, check, date, index, integer, jsonb, numeric, pgSchema, serial, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

/** El módulo inventory es dueño del schema `inventory`. Referencia categorías de setup solo por id. */
export const inventorySchema = pgSchema("inventory");

export const products = inventorySchema.table(
  "products",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    categoryId: uuid("category_id").notNull(),
    unit: text("unit").notNull(),
    attributes: jsonb("attributes").$type<Record<string, string | number | boolean>>().notNull().default({}),
    archived: boolean("archived").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("products_name_trgm_idx").using("gin", t.name.op("gin_trgm_ops")),
    index("products_category_idx").on(t.categoryId),
    // Un nombre activo por producto (sin distinguir mayúsculas): cubre la carrera de dos altas simultáneas.
    uniqueIndex("products_name_active_uq").on(sql`lower(${t.name})`).where(sql`${t.archived} = false`),
  ],
);

export const variants = inventorySchema.table(
  "variants",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    sku: text("sku").notNull(),
    /** Valores de los ejes: { size: "M", color: "negro" }. Vacío = variante única. */
    options: jsonb("options").$type<Record<string, string>>().notNull().default({}),
    label: text("label").notNull(),
    stock: numeric("stock", { precision: 14, scale: 3 }).notNull().default("0"),
    /** null = usa el mínimo por defecto de la categoría. */
    minStock: numeric("min_stock", { precision: 14, scale: 3 }),
    cost: numeric("cost", { precision: 14, scale: 2 }),
    price: numeric("price", { precision: 14, scale: 2 }),
    /** Evita repetir la alerta de stock bajo hasta que se reponga. */
    lowStockAlertedAt: timestamp("low_stock_alerted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    /** Orden de alta: created_at es el now() de la transacción y se repite entre variantes creadas juntas. */
    seq: serial("seq").notNull(),
  },
  (t) => [
    uniqueIndex("variants_sku_uq").on(t.sku),
    uniqueIndex("variants_product_label_uq").on(t.productId, sql`lower(${t.label})`),
    // Política del negocio: nunca stock negativo (la venta se bloquea antes).
    check("variants_stock_non_negative", sql`${t.stock} >= 0`),
  ],
);

export const stockMovements = inventorySchema.table(
  "stock_movements",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    variantId: uuid("variant_id")
      .notNull()
      .references(() => variants.id, { onDelete: "cascade" }),
    /** initial | purchase | sale | adjustment | reversal */
    kind: text("kind").notNull(),
    /** Con signo: + entra, - sale. */
    quantity: numeric("quantity", { precision: 14, scale: 3 }).notNull(),
    stockAfter: numeric("stock_after", { precision: 14, scale: 3 }).notNull(),
    /** Documento origen: sale | purchase (de cualquier módulo), por id. */
    refType: text("ref_type"),
    refId: uuid("ref_id"),
    reversesId: uuid("reverses_id"),
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("stock_movements_variant_idx").on(t.variantId), index("stock_movements_ref_idx").on(t.refType, t.refId)],
);

export const purchases = inventorySchema.table("purchases", {
  id: uuid("id").primaryKey().defaultRandom(),
  number: serial("number").notNull(),
  supplier: text("supplier"),
  invoiceNumber: text("invoice_number"),
  occurredOn: date("occurred_on").notNull(),
  paymentMethod: text("payment_method"),
  total: numeric("total", { precision: 14, scale: 2 }).notNull(),
  /** active | voided */
  status: text("status").notNull().default("active"),
  voidReason: text("void_reason"),
  voidedAt: timestamp("voided_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const purchaseLines = inventorySchema.table("purchase_lines", {
  id: uuid("id").primaryKey().defaultRandom(),
  purchaseId: uuid("purchase_id")
    .notNull()
    .references(() => purchases.id, { onDelete: "cascade" }),
  variantId: uuid("variant_id")
    .notNull()
    .references(() => variants.id),
  productName: text("product_name").notNull(),
  variantLabel: text("variant_label").notNull(),
  quantity: numeric("quantity", { precision: 14, scale: 3 }).notNull(),
  unitCost: numeric("unit_cost", { precision: 14, scale: 2 }).notNull(),
  lineTotal: numeric("line_total", { precision: 14, scale: 2 }).notNull(),
  position: integer("position").notNull().default(0),
});
