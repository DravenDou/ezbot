import { sql } from "drizzle-orm";
import { boolean, check, date, integer, jsonb, numeric, pgSchema, primaryKey, serial, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

/** El módulo setup es dueño del schema `setup`: configuración del negocio y su esquema dinámico. */
export const setupSchema = pgSchema("setup");

export const business = setupSchema.table(
  "business",
  {
    id: integer("id").primaryKey().default(1),
    name: text("name"),
    type: text("type").notNull(),
    locale: text("locale").notNull(),
    currency: text("currency").notNull(),
    timezone: text("timezone").notNull(),
    modules: text("modules").array().notNull(),
    financeProfile: text("finance_profile"),
    units: jsonb("units").$type<string[]>().notNull().default([]),
    paymentMethods: jsonb("payment_methods").$type<string[]>().notNull().default([]),
    dailySummaryHour: integer("daily_summary_hour").notNull().default(21),
    ownerChatId: text("owner_chat_id"),
    lastSummaryOn: date("last_summary_on"),
    briefingHour: integer("briefing_hour").notNull().default(8),
    lastBriefingOn: date("last_briefing_on"),
    configuredAt: timestamp("configured_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("business_singleton", sql`${t.id} = 1`),
    check("business_summary_hour", sql`${t.dailySummaryHour} between 0 and 23`),
    check("business_briefing_hour", sql`${t.briefingHour} between 0 and 23`),
  ],
);

/**
 * Widgets enviados al chat (panel fijado, caja rápida…): qué muestra cada mensaje, para responder
 * sus pedidos (un toque en la caja llega como índices, no como ids) y actualizarlos después.
 */
// Los ids de mensaje de Telegram son únicos dentro de un chat, no entre chats: la clave es (chat, mensaje).
export const widgets = setupSchema.table(
  "widgets",
  {
    chatId: text("chat_id").notNull(),
    messageId: text("message_id").notNull(),
    kind: text("kind").notNull(),
    data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.chatId, t.messageId] })],
);

export const categories = setupSchema.table(
  "categories",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** inventory | income | expense */
    module: text("module").notNull(),
    /** Clave de sistema (de la plantilla); null en las que crea el usuario. */
    key: text("key"),
    name: text("name").notNull(),
    defaultMinStock: numeric("default_min_stock", { precision: 14, scale: 3 }),
    variantOptions: jsonb("variant_options").$type<Record<string, string[]>>(),
    origin: text("origin").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    /** Orden de alta: created_at es el now() de la transacción y se repite entre categorías creadas juntas. */
    seq: serial("seq").notNull(),
  },
  (t) => [
    uniqueIndex("categories_module_name_uq").on(t.module, sql`lower(${t.name})`),
    uniqueIndex("categories_module_key_uq").on(t.module, t.key),
  ],
);

export const fieldDefinitions = setupSchema.table(
  "field_definitions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** product | variant | transaction */
    entity: text("entity").notNull(),
    key: text("key").notNull(),
    label: text("label").notNull(),
    /** text | number | date | select | boolean */
    type: text("type").notNull(),
    options: jsonb("options").$type<string[]>().notNull().default([]),
    suggestions: jsonb("suggestions").$type<string[]>().notNull().default([]),
    required: boolean("required").notNull().default(false),
    origin: text("origin").notNull(),
    position: integer("position").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("field_definitions_entity_key_uq").on(t.entity, t.key)],
);
