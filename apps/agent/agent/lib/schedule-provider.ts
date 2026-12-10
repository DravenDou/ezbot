import { createHash } from "node:crypto";
import { localClock, type ScheduleExpression } from "@eveproy/core";
import type { ScheduleProvider, ScheduleProviderContext } from "eve/schedules";
import { core } from "./core.ts";

/**
 * Toda tarea queda en la hora local del negocio:
 * - sin zona horaria (el modelo la omitió), la hora es la del negocio;
 * - en UTC (eve convierte "en 30 minutos" a UTC), se pasa a la hora local del mismo instante,
 *   así la lista de tareas muestra la hora que el dueño espera.
 */
async function inBusinessTime<T extends ScheduleExpression | undefined>(expression: T): Promise<T> {
  if (!expression || (expression.timezone && expression.timezone !== "UTC")) return expression;
  const timezone = (await core().setup.getBusiness())?.timezone;
  if (!timezone || timezone === "UTC") return expression;
  if (!expression.timezone) return { ...expression, timezone } as T;
  if (expression.type !== "single") return expression;
  const local = localClock(new Date(`${expression.at.slice(0, 16)}:00Z`), timezone);
  return { type: "single", at: `${local.date}T${local.time}`, timezone } as T;
}

/**
 * Proveedor de tareas programadas de eve sobre Postgres (core.scheduler). El que trae eve usa Vercel Schedules;
 * este sirve en cualquier servidor (Coolify, Docker). eve sigue validando el payload, pidiendo aprobación y
 * revisando quién puede ver cada tarea; aquí solo se guarda, se calcula la próxima vez y se entrega.
 *
 * Las corridas a su hora las entrega el reloj de schedules/tasks-clock.ts. `invoke` es "córrela ahora"
 * (schedule__tasks__invoke): si justo le tocaba, cuenta como esa corrida; si no, es una corrida extra.
 */
export function postgresScheduleProvider(): ScheduleProvider {
  const scope = (ctx: ScheduleProviderContext) => ({ collection: ctx.collection, namespace: ctx.namespace });
  return {
    kind: "eveproy-postgres",
    validateExpression: (expression) => core().scheduler.validateExpression(expression),
    create: async (ctx, schedule) => core().scheduler.create(scope(ctx), { ...schedule, expression: await inBusinessTime(schedule.expression) }),
    list: (ctx, query) => core().scheduler.list(scope(ctx), query),
    get: (ctx, name) => core().scheduler.get(scope(ctx), name),
    update: async (ctx, name, patch) => core().scheduler.update(scope(ctx), name, { ...patch, expression: await inBusinessTime(patch.expression) }),
    enable: (ctx, name) => core().scheduler.enable(scope(ctx), name),
    disable: (ctx, name) => core().scheduler.disable(scope(ctx), name),
    delete: (ctx, name) => core().scheduler.delete(scope(ctx), name),
    async invoke(ctx, name) {
      if (!ctx.target.deliver) throw new Error("This server cannot run scheduled tasks.");
      const claim = await core().scheduler.claim(scope(ctx), name);
      if (!claim.occurrence) {
        if (claim.state === "completed") throw new Error(`Completed schedule ${JSON.stringify(name)} cannot be invoked.`);
        // Corrida extra: no gasta la próxima programada. El id se deriva de la operación, así un reintento de eve no la repite.
        const executionId = `manual_${createHash("sha256").update(ctx.operationId).digest("base64url")}`;
        await ctx.target.deliver({
          payload: claim.payload,
          occurrence: { executionId, name, scheduleId: claim.scheduleId, scheduledAt: new Date().toISOString() },
        });
        return;
      }
      try {
        await ctx.target.deliver({ payload: claim.payload, occurrence: claim.occurrence });
        await core().scheduler.delivered(scope(ctx), name);
      } catch (error) {
        const { retry } = await core().scheduler.failed(scope(ctx), name, claim.occurrence, String(error));
        console.error(`[tasks] ${name} failed${retry ? ", retrying next minute" : ""}`, error);
        throw error;
      }
    },
  };
}
