import type { ScheduleScopeContext } from "eve/schedules";
import { defineDynamicSchedules } from "eve/schedules";
import { z } from "zod";
import telegram from "../channels/telegram.ts";
import { core } from "../lib/core.ts";
import { refreshLocale } from "../lib/locale.ts";
import { postgresScheduleProvider } from "../lib/schedule-provider.ts";
import { creatorStillAllowed, isAllowedTelegramUser, taskLabel, taskMessage } from "../lib/scheduled-tasks.ts";

/**
 * Un solo negocio: todas las tareas son del dueño y las gestionan los usuarios permitidos de Telegram.
 * Sin usuario (el propio servidor) solo se pueden ver y correr.
 */
function ownerScope(context: ScheduleScopeContext): string | null {
  const who = context.session.auth.current;
  if (!who || (who.principalType === "runtime" && who.principalId === "eve:app")) {
    return context.operation === "invoke" || context.operation === "list" || context.operation === "get" ? "owner" : null;
  }
  // Solo existe en `eve dev` y en `eve eval`.
  if (who.principalType === "local-dev") return "owner";
  return who.principalType === "user" && isAllowedTelegramUser(who.principalId) ? "owner" : null;
}

/**
 * Tareas que el agente hace solo, una vez o repetidas: "cada viernes a las 18 mándame cuánto vendí",
 * "el 1 de cada mes revisa qué no se vende". Las herramientas para crearlas, verlas, pausarlas y borrarlas
 * (schedule__tasks__*) las genera eve; crear, cambiar o borrar pide aprobación con botones.
 * Se guardan en Postgres (lib/schedule-provider.ts) y las corre a su hora el reloj de tasks-clock.ts;
 * este `run` es el de "córrela ahora" (schedule__tasks__invoke).
 */
export default defineDynamicSchedules({
  id: "tasks",
  description:
    "Work YOU do by yourself later or on a repeating schedule and send to the owner (a sales report every Friday, a stock check every morning). " +
    "Not for reminding the owner to do something: that is add_note with a reminder. " +
    "Timing: cron with the business timezone for repeating work, single with a local date and time for one time, delay for 'in N minutes'.",
  inputSchema: z
    .object({
      task: z
        .string()
        .min(3)
        .max(1000)
        .describe("What to do when it runs, as a complete instruction in the owner's language, e.g. 'Mándame las ventas de la semana comparadas con la anterior'."),
    })
    .strict(),
  provider: postgresScheduleProvider(),
  scope: ownerScope,
  async auth({ principal, schedule }) {
    if (creatorStillAllowed(principal)) return { attributes: {} };
    // Quien la creó ya no tiene acceso: se pausa para que no siga fallando cada vez.
    await schedule.disable();
    return null;
  },
  async run({ payload, occurrence, to }) {
    const config = await core().setup.getBusiness();
    if (!config?.ownerChatId) throw new Error("The owner's chat is not known yet.");
    await refreshLocale();
    // Corre como el dueño (quien la creó), en una conversación nueva en su chat.
    const label = taskLabel(occurrence.name);
    await to(telegram, { chatId: config.ownerChatId }).send(taskMessage(label, payload.task), {
      idempotencyKey: occurrence.executionId,
      title: label,
    });
  },
});
