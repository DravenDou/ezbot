import { sql } from "drizzle-orm";
import { bigint, boolean, check, date, index, jsonb, numeric, pgSchema, serial, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

/** El módulo assistant (lo personal del dueño: pendientes, memoria, documentos) es dueño del schema `assistant`. */
export const assistantSchema = pgSchema("assistant");

export type Recurrence = { freq: "daily" | "weekly" | "monthly"; weekdays?: number[]; day?: number };

/** Pendientes (con fecha, hora y recordatorio opcionales) y notas sueltas. */
export const notes = assistantSchema.table(
  "notes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    number: serial("number").notNull(),
    /** task | note */
    kind: text("kind").notNull().default("task"),
    /** business | personal */
    scope: text("scope").notNull().default("business"),
    text: text("text").notNull(),
    dueOn: date("due_on"),
    /** Hora local "HH:MM" en la zona del negocio. */
    dueTime: text("due_time"),
    /** Próximo aviso (instante UTC). */
    remindAt: timestamp("remind_at", { withTimezone: true }),
    remindedAt: timestamp("reminded_at", { withTimezone: true }),
    recurrence: jsonb("recurrence").$type<Recurrence>(),
    /** open | done | cancelled */
    status: text("status").notNull().default("open"),
    doneAt: timestamp("done_at", { withTimezone: true }),
    lastDoneOn: date("last_done_on"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("notes_kind", sql`${t.kind} in ('task', 'note')`),
    check("notes_scope", sql`${t.scope} in ('business', 'personal')`),
    check("notes_status", sql`${t.status} in ('open', 'done', 'cancelled')`),
    index("notes_open_due_idx").on(t.dueOn).where(sql`${t.status} = 'open'`),
    index("notes_remind_idx").on(t.remindAt).where(sql`${t.status} = 'open' and ${t.remindAt} is not null`),
  ],
);

/** Cosas que el dueño le pidió al agente recordar ("los sábados cierro a las 14"). */
export const memories = assistantSchema.table(
  "memories",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    number: serial("number").notNull(),
    /** business | personal */
    scope: text("scope").notNull().default("business"),
    text: text("text").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    forgottenAt: timestamp("forgotten_at", { withTimezone: true }),
  },
  (t) => [check("memories_scope", sql`${t.scope} in ('business', 'personal')`)],
);

/**
 * Archivos que el dueño mandó por Telegram (facturas, garantías, contratos). El archivo queda en Telegram:
 * se guarda su file_id y se reenvía con él, sin almacenamiento propio.
 */
export const documents = assistantSchema.table(
  "documents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    number: serial("number").notNull(),
    chatId: text("chat_id").notNull(),
    telegramFileId: text("telegram_file_id").notNull(),
    fileUniqueId: text("file_unique_id").notNull(),
    /** photo | document */
    media: text("media").notNull(),
    mimeType: text("mime_type"),
    fileName: text("file_name"),
    size: bigint("size", { mode: "number" }),
    caption: text("caption"),
    /** Se archiva cuando el agente le pone título: invoice | receipt | warranty | contract | id | other */
    filed: boolean("filed").notNull().default(false),
    kind: text("kind"),
    title: text("title"),
    description: text("description"),
    tags: jsonb("tags").$type<string[]>().notNull().default([]),
    /** business | personal */
    scope: text("scope").notNull().default("business"),
    documentDate: date("document_date"),
    amount: numeric("amount", { precision: 14, scale: 2 }),
    /** Hasta cuándo vale (garantías, contratos): se avisa antes. */
    expiresOn: date("expires_on"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [
    check("documents_scope", sql`${t.scope} in ('business', 'personal')`),
    uniqueIndex("documents_file_unique_uq").on(t.fileUniqueId).where(sql`${t.deletedAt} is null`),
  ],
);
