import { localDateParts } from "@eveproy/core";
import { defineSchedule } from "eve/schedules";
import telegram from "../channels/telegram.ts";
import { core } from "../lib/core.ts";
import { refreshLocale } from "../lib/locale.ts";
import { refreshPanel, sendBriefing } from "../lib/widgets/send.ts";

/**
 * Corre cada hora. A la hora del briefing del negocio (8:00 por defecto, en su zona horaria) envía la tarjeta
 * de la mañana (widget) y le pasa los datos al agente para que escriba 2-3 recomendaciones concretas.
 * Además refresca el panel fijado, así cambia de día aunque nadie escriba.
 */
export default defineSchedule({
  cron: "0 * * * *",
  timezone: "UTC",
  async run({ to, waitUntil, appAuth }) {
    const c = core();
    const config = await c.setup.getBusiness();
    if (!config?.ownerChatId || !config.modules.includes("sales")) return;
    await refreshPanel();
    const { date, hour } = localDateParts(new Date(), config.timezone);
    if (hour !== config.briefingHour || config.lastBriefingOn === date) return;

    // Se marca antes de enviar: un reintento no manda el briefing dos veces.
    await c.setup.updateSettings({ lastBriefingOn: date });
    await refreshLocale();
    const { state, details } = await sendBriefing(config.ownerChatId);
    const data = {
      yesterday: { date: state.d, total: state.s, usualForThatWeekday: details.avg, estimatedProfit: details.profit.profit },
      monthToDate: state.m[0],
      lastMonthSamePeriod: state.m[1],
      runningOut: details.forecast.slice(0, 5),
      costChanges: details.costs.slice(0, 3),
      noSalesIn30Days: details.dead.slice(0, 5).map((d) => d.name),
      fixedExpensesNext3Days: config.modules.includes("finance")
        ? (await c.finance.upcomingRecurring(3)).map((r) => ({ description: r.description, amount: r.amount, on: r.nextOn }))
        : [],
    };
    waitUntil(
      to(telegram, { chatId: config.ownerChatId }).send(`[morning_briefing] ${JSON.stringify(data)}`, { auth: appAuth }),
    );
  },
});
