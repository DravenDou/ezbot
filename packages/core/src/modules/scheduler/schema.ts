import { sql } from "drizzle-orm";
import { bigserial, check, index, integer, jsonb, pgSchema, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import type { ScheduleExpression } from "../../shared/cron.ts";

/** El módulo scheduler es dueño del schema `scheduler`: las tareas que el dueño programa desde el chat. */
export const schedulerSchema = pgSchema("scheduler");

/**
 * Una tarea programada de eve (defineDynamicSchedules). eve decide quién puede verla (collection y namespace)
 * y qué guarda en `payload`; aquí se guarda tal cual y se calcula cuándo le toca correr.
 */
export const schedules = schedulerSchema.table(
  "schedules",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    collection: text("collection").notNull(),
    namespace: text("namespace").notNull(),
    /** Nombre único que usa eve para gestionarla ("ventas-semanales--<uuid>"). */
    name: text("name").notNull(),
    scheduleId: text("schedule_id").notNull(),
    expression: jsonb("expression").$type<ScheduleExpression>().notNull(),
    payload: jsonb("payload").notNull(),
    state: text("state").$type<"active" | "inactive" | "completed">().notNull(),
    nextRunAt: timestamp("next_run_at", { withTimezone: true }),
    lastRunAt: timestamp("last_run_at", { withTimezone: true }),
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("schedules_state", sql`${t.state} in ('active', 'inactive', 'completed')`),
    uniqueIndex("schedules_name_uq").on(t.collection, t.namespace, t.name),
    uniqueIndex("schedules_schedule_id_uq").on(t.scheduleId),
    index("schedules_due_idx").on(t.nextRunAt).where(sql`${t.state} = 'active'`),
  ],
);
