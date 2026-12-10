import { defineSchedule } from "eve/schedules";
import telegram from "../channels/telegram.ts";
import { core } from "../lib/core.ts";
import { refreshLocale } from "../lib/locale.ts";
import { creatorAuth, creatorStillAllowed, readStoredTask, taskLabel, taskMessage } from "../lib/scheduled-tasks.ts";

/**
 * Reloj de las tareas programadas desde el chat (schedules/tasks.ts). Cada minuto toma las que ya tocan
 * (una sola vez aunque haya dos servidores) y abre una conversación en el chat del dueño con la tarea.
 *
 * Fuera de Vercel, eve no puede entregar una tarea desde un reloj (su entrega necesita la cola de Vercel),
 * así que este reloj hace lo mismo que eve antes de cada corrida: revisa que quien la creó siga teniendo acceso
 * y corre la tarea con su identidad. La clave de idempotencia evita mandarla dos veces si se reintenta.
 */
export default defineSchedule({
  cron: "* * * * *",
  timezone: "UTC",
  async run({ to }) {
    const due = await core().scheduler.due();
    if (due.length === 0) return;
    const config = await core().setup.getBusiness();
    if (!config?.ownerChatId) return;
    await refreshLocale();
    for (const task of due) {
      const claim = await core().scheduler.claim(task, task.name);
      if (!claim.occurrence) continue;
      const stored = readStoredTask(claim.payload);
      if (!stored || !creatorStillAllowed(stored.creator)) {
        // Quien la creó ya no tiene acceso: se pausa para que no siga intentando.
        await core().scheduler.disable(task, task.name);
        console.warn(`[tasks] ${task.name} paused: its creator can no longer use the bot`);
        continue;
      }
      const label = taskLabel(task.name);
      try {
        await to(telegram, { chatId: config.ownerChatId }).send(taskMessage(label, stored.task), {
          auth: creatorAuth(stored.creator),
          idempotencyKey: claim.occurrence.executionId,
          title: label,
        });
        await core().scheduler.delivered(task, task.name);
      } catch (error) {
        const { retry } = await core().scheduler.failed(task, task.name, claim.occurrence, String(error));
        console.error(`[tasks] ${task.name} failed${retry ? ", retrying next minute" : ""}`, error);
      }
    }
  },
});
