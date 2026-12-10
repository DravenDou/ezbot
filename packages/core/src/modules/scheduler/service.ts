import { randomUUID } from "node:crypto";
import { and, asc, eq, lte, sql } from "drizzle-orm";
import { nextScheduleRun, validateScheduleExpression, type ScheduleExpression } from "../../shared/cron.ts";
import type { Db } from "../../shared/db.ts";
import { DomainError } from "../../shared/errors.ts";
import { schedules } from "./schema.ts";

type Deps = { db: Db };

/** Dónde vive una tarea: eve separa las tareas por colección y por dueño (namespace). */
export type ScheduleScope = { collection: string; namespace: string };
export type ScheduleState = "active" | "inactive" | "completed";

/** Lo que eve puede leer de vuelta: nunca el payload ni quién la creó. */
export interface ScheduleView {
  name: string;
  scheduleId: string;
  expression: ScheduleExpression;
  state: ScheduleState;
  createdAt: number;
  updatedAt: number;
}

export interface ScheduleOccurrence {
  executionId: string;
  name: string;
  scheduleId: string;
  scheduledAt: string;
}

/** Una corrida reclamada: `occurrence` es null cuando no le tocaba (una corrida manual). */
export interface ScheduleClaim {
  scheduleId: string;
  payload: unknown;
  state: ScheduleState;
  occurrence: ScheduleOccurrence | null;
}

/** Reintentos de una corrida que no se pudo entregar, con el mismo executionId. */
const MAX_ATTEMPTS = 3;

type Row = typeof schedules.$inferSelect;

function view(row: Row): ScheduleView {
  return {
    name: row.name,
    scheduleId: row.scheduleId,
    expression: row.expression,
    state: row.state,
    createdAt: row.createdAt.getTime(),
    updatedAt: row.updatedAt.getTime(),
  };
}

function byName(scope: ScheduleScope, name: string) {
  return and(eq(schedules.collection, scope.collection), eq(schedules.namespace, scope.namespace), eq(schedules.name, name));
}

function notFound(name: string): never {
  throw new DomainError("NOT_FOUND", `Schedule ${JSON.stringify(name)} was not found.`, { name });
}

export function createSchedulerModule({ db }: Deps) {
  async function find(scope: ScheduleScope, name: string): Promise<Row | null> {
    const [row] = await db.select().from(schedules).where(byName(scope, name));
    return row ?? null;
  }

  async function patch(scope: ScheduleScope, name: string, values: Partial<typeof schedules.$inferInsert>): Promise<ScheduleView> {
    const [row] = await db
      .update(schedules)
      .set({ ...values, updatedAt: new Date() })
      .where(byName(scope, name))
      .returning();
    return row ? view(row) : notFound(name);
  }

  return {
    validateExpression(expression: ScheduleExpression): void {
      validateScheduleExpression(expression);
    },

    /** Idempotente: eve puede repetir la misma creación (mismo nombre único) y recibe la que ya existe. */
    async create(scope: ScheduleScope, input: { name: string; expression: ScheduleExpression; payload: unknown }): Promise<ScheduleView> {
      validateScheduleExpression(input.expression);
      const now = new Date();
      const next = nextScheduleRun(input.expression, now);
      // Una tarea de una sola vez con la hora ya pasada nace terminada, igual que en eve.
      const completed = input.expression.type === "single" && (!next || next.getTime() <= now.getTime());
      const [row] = await db
        .insert(schedules)
        .values({
          ...scope,
          name: input.name,
          scheduleId: `pg_${randomUUID()}`,
          expression: input.expression,
          payload: input.payload,
          state: completed ? "completed" : "active",
          nextRunAt: completed ? null : next,
        })
        .onConflictDoNothing()
        .returning();
      if (row) return view(row);
      const existing = await find(scope, input.name);
      return existing ? view(existing) : notFound(input.name);
    },

    async get(scope: ScheduleScope, name: string): Promise<ScheduleView | null> {
      const row = await find(scope, name);
      return row ? view(row) : null;
    },

    async list(scope: ScheduleScope, query: { cursor?: string; limit?: number } = {}): Promise<{ cursor: string | null; data: ScheduleView[] }> {
      const offset = query.cursor ? Number(query.cursor) : 0;
      if (!Number.isSafeInteger(offset) || offset < 0) throw new DomainError("VALIDATION", "Invalid schedule cursor.");
      const limit = query.limit ?? 20;
      const rows = await db
        .select()
        .from(schedules)
        .where(and(eq(schedules.collection, scope.collection), eq(schedules.namespace, scope.namespace)))
        .orderBy(asc(schedules.createdAt), asc(schedules.id))
        .limit(limit + 1)
        .offset(offset);
      const data = rows.slice(0, limit).map(view);
      return { cursor: rows.length > limit ? String(offset + limit) : null, data };
    },

    /** Cambia la hora, el payload o ambos. No cambia el estado: una tarea pausada sigue pausada. */
    async update(scope: ScheduleScope, name: string, input: { expression?: ScheduleExpression; payload?: unknown }): Promise<ScheduleView> {
      const row = (await find(scope, name)) ?? notFound(name);
      const values: Partial<typeof schedules.$inferInsert> = {};
      if (input.payload !== undefined) values.payload = input.payload;
      if (input.expression !== undefined) {
        validateScheduleExpression(input.expression);
        values.expression = input.expression;
        if (row.state === "active") values.nextRunAt = nextScheduleRun(input.expression, new Date());
      }
      return patch(scope, name, values);
    },

    async enable(scope: ScheduleScope, name: string): Promise<ScheduleView> {
      const row = (await find(scope, name)) ?? notFound(name);
      return patch(scope, name, { state: "active", nextRunAt: nextScheduleRun(row.expression, new Date()), attempts: 0 });
    },

    async disable(scope: ScheduleScope, name: string): Promise<ScheduleView> {
      return patch(scope, name, { state: "inactive", nextRunAt: null });
    },

    async delete(scope: ScheduleScope, name: string): Promise<boolean> {
      const rows = await db.delete(schedules).where(byName(scope, name)).returning({ id: schedules.id });
      return rows.length > 0;
    },

    /** Las tareas que ya tocan, las más atrasadas primero. */
    async due(limit = 20): Promise<Array<ScheduleScope & { name: string }>> {
      return db
        .select({ collection: schedules.collection, namespace: schedules.namespace, name: schedules.name })
        .from(schedules)
        .where(and(eq(schedules.state, "active"), lte(schedules.nextRunAt, new Date())))
        .orderBy(asc(schedules.nextRunAt))
        .limit(limit);
    },

    /**
     * Toma la corrida que toca, una sola vez aunque dos procesos lo intenten: avanza a la próxima (o termina la tarea
     * de una sola vez) dentro de una transacción con la fila bloqueada. Si no tocaba, devuelve occurrence null.
     */
    async claim(scope: ScheduleScope, name: string): Promise<ScheduleClaim> {
      return db.transaction(async (tx) => {
        const [row] = await tx.select().from(schedules).where(byName(scope, name)).for("update");
        if (!row) notFound(name);
        const now = new Date();
        const dueAt = row.nextRunAt;
        if (row.state !== "active" || !dueAt || dueAt.getTime() > now.getTime()) {
          return { scheduleId: row.scheduleId, payload: row.payload, state: row.state, occurrence: null };
        }
        const single = row.expression.type === "single";
        // Si el servidor estuvo apagado, se manda una sola corrida atrasada y se sigue desde ahora.
        const next = single ? null : nextScheduleRun(row.expression, now);
        const state: ScheduleState = single || !next ? "completed" : "active";
        await tx.update(schedules).set({ state, nextRunAt: next, lastRunAt: now, updatedAt: now }).where(eq(schedules.id, row.id));
        const scheduledAt = dueAt.toISOString();
        return {
          scheduleId: row.scheduleId,
          payload: row.payload,
          state,
          occurrence: { executionId: `${row.scheduleId}:${scheduledAt}`, name: row.name, scheduleId: row.scheduleId, scheduledAt },
        };
      });
    },

    /** La corrida se entregó: se limpian los reintentos. */
    async delivered(scope: ScheduleScope, name: string): Promise<void> {
      await db.update(schedules).set({ attempts: 0, lastError: null }).where(byName(scope, name));
    },

    /**
     * La corrida no se pudo entregar: vuelve a tocar en el próximo minuto, con el mismo executionId, hasta
     * MAX_ATTEMPTS veces. Después queda el error guardado y la tarea sigue con su próxima corrida.
     */
    async failed(scope: ScheduleScope, name: string, occurrence: ScheduleOccurrence, error: string): Promise<{ retry: boolean }> {
      const [row] = await db
        .update(schedules)
        .set({
          state: "active",
          nextRunAt: new Date(occurrence.scheduledAt),
          attempts: sql`${schedules.attempts} + 1`,
          lastError: error.slice(0, 1000),
          updatedAt: new Date(),
        })
        .where(and(byName(scope, name), sql`${schedules.attempts} + 1 < ${MAX_ATTEMPTS}`))
        .returning({ id: schedules.id });
      if (row) return { retry: true };
      await db.update(schedules).set({ attempts: 0, lastError: error.slice(0, 1000) }).where(byName(scope, name));
      return { retry: false };
    },
  };
}

export type SchedulerModule = ReturnType<typeof createSchedulerModule>;
