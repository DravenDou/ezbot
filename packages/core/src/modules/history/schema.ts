import { sql } from "drizzle-orm";
import { bigserial, check, customType, index, pgSchema, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";

const tsvector = customType<{ data: string }>({ dataType: () => "tsvector" });

/** El módulo history es dueño del schema `history`: la copia buscable de lo que se habló por el chat. */
export const historySchema = pgSchema("history");

/**
 * Cada mensaje del dueño y cada respuesta del bot. eve guarda la conversación en su propio formato
 * (no se puede consultar con SQL); esta copia es la que se busca por palabras.
 */
export const messages = historySchema.table(
  "messages",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    /** Chat de Telegram. */
    chatId: text("chat_id").notNull(),
    /** Clave del mensaje en su chat ("m:<id de Telegram>" o "r:<turno>:<parte>"): así nunca se guarda dos veces. */
    ref: text("ref").notNull(),
    /** owner | bot */
    role: text("role").notNull(),
    text: text("text").notNull(),
    /** Texto sin acentos, en minúsculas y con raíces del idioma del negocio ("compré" encuentra "compra"). */
    search: tsvector("search").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("messages_role", sql`${t.role} in ('owner', 'bot')`),
    uniqueIndex("messages_ref_uq").on(t.chatId, t.ref),
    index("messages_search_idx").using("gin", t.search),
    // Para errores de tipeo ("ferosur" encuentra "Ferrosur"): trigramas del texto sin acentos.
    index("messages_trgm_idx").using("gin", sql`translate(lower(${t.text}), 'áéíóúüñàèìòùç', 'aeiouunaeiouc') gin_trgm_ops`),
    index("messages_created_idx").on(t.createdAt),
  ],
);
