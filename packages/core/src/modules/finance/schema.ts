import { sql } from "drizzle-orm";
import { check, date, index, jsonb, numeric, pgSchema, serial, text, timestamp, uuid } from "drizzle-orm/pg-core";

/** El módulo finance es dueño del schema `finance`. */
export const financeSchema = pgSchema("finance");

export const transactions = financeSchema.table(
  "transactions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    number: serial("number").notNull(),
    /** income | expense */
    kind: text("kind").notNull(),
    categoryId: uuid("category_id").notNull(),
    amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
    occurredOn: date("occurred_on").notNull(),
    description: text("description"),
    paymentMethod: text("payment_method"),
    attributes: jsonb("attributes").$type<Record<string, string | number | boolean>>().notNull().default({}),
    /** manual | sale | purchase */
    source: text("source").notNull().default("manual"),
    sourceId: uuid("source_id"),
    /** active | voided */
    status: text("status").notNull().default("active"),
    voidReason: text("void_reason"),
    voidedAt: timestamp("voided_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("transactions_amount_positive", sql`${t.amount} > 0`),
    index("transactions_occurred_on_idx").on(t.occurredOn),
    index("transactions_source_idx").on(t.source, t.sourceId),
  ],
);
