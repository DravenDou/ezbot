import { sql } from "drizzle-orm";
import { boolean, check, date, index, integer, jsonb, numeric, pgSchema, serial, text, timestamp, uuid } from "drizzle-orm/pg-core";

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

/** Gastos (o ingresos) fijos: se registran solos en su fecha, cada mes o cada semana. */
export const recurringTransactions = financeSchema.table(
  "recurring_transactions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    number: serial("number").notNull(),
    /** income | expense */
    kind: text("kind").notNull().default("expense"),
    categoryId: uuid("category_id").notNull(),
    amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
    description: text("description").notNull(),
    paymentMethod: text("payment_method"),
    /** monthly | weekly */
    frequency: text("frequency").notNull().default("monthly"),
    /** Día del mes pedido (1-31): en meses más cortos se usa el último día. */
    dayOfMonth: integer("day_of_month"),
    nextOn: date("next_on").notNull(),
    lastRunOn: date("last_run_on"),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  },
  (t) => [
    check("recurring_amount_positive", sql`${t.amount} > 0`),
    check("recurring_day_of_month", sql`${t.dayOfMonth} is null or ${t.dayOfMonth} between 1 and 31`),
    index("recurring_next_on_idx").on(t.nextOn).where(sql`${t.active}`),
  ],
);
