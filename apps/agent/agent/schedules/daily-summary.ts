import { localDateParts } from "@eveproy/core";
import { defineSchedule } from "eve/schedules";
import telegram from "../channels/telegram.ts";
import { core } from "../lib/core.ts";

/**
 * Corre cada hora y envía el resumen del día cuando en la zona horaria del negocio
 * es la hora configurada (21:00 por defecto). La zona y la hora viven en la base de datos,
 * así que se pueden cambiar hablando con el agente sin redeploy.
 */
export default defineSchedule({
  cron: "0 * * * *",
  timezone: "UTC",
  async run({ to, waitUntil, appAuth }) {
    const c = core();
    const config = await c.setup.getBusiness();
    if (!config?.ownerChatId) return;
    const { date, hour } = localDateParts(new Date(), config.timezone);
    if (hour !== config.dailySummaryHour || config.lastSummaryOn === date) return;

    // Se marca antes de enviar: un reintento no manda el resumen dos veces.
    await c.setup.updateSettings({ lastSummaryOn: date });

    const data: Record<string, unknown> = { date, currency: config.currency };
    if (config.modules.includes("sales")) data.sales = await c.sales.report({ from: date, to: date });
    if (config.modules.includes("finance")) data.finance = await c.finance.summary({ from: date, to: date });
    if (config.modules.includes("inventory")) data.restock = await c.inventory.lowStock();
    // Lo que quedó sin hacer hoy (los sin fecha no: serían siempre los mismos).
    const agenda = await c.assistant.agenda();
    data.tasksStillOpenToday = [...agenda.overdue, ...agenda.today].map((n) => ({ number: n.number, text: n.text }));

    waitUntil(
      to(telegram, { chatId: config.ownerChatId }).send(`[daily_summary] ${JSON.stringify(data)}`, { auth: appAuth }),
    );
  },
});
