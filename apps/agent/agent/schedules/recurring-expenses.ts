import { formatMoney, localDateParts } from "@eveproy/core";
import { defineSchedule } from "eve/schedules";
import { core } from "../lib/core.ts";
import { refreshLocale, t } from "../lib/locale.ts";
import { sendRich } from "../lib/widgets/fallback.ts";

/**
 * Corre cada hora. Desde la hora del briefing (8:00 por defecto, en la zona del negocio) registra los gastos e
 * ingresos fijos que tocan hoy y le avisa al dueño con una tabla. Registrar es idempotente: lo de hoy no se repite.
 */
export default defineSchedule({
  cron: "5 * * * *",
  timezone: "UTC",
  async run() {
    const c = core();
    const config = await c.setup.getBusiness();
    if (!config?.modules.includes("finance")) return;
    if (localDateParts(new Date(), config.timezone).hour < config.briefingHour) return;
    const recorded = await c.finance.runDueRecurring();
    if (recorded.length === 0 || !config.ownerChatId) return;
    await refreshLocale();
    const fmt = (value: number) => formatMoney(config, value);
    const day = (date: string) =>
      new Intl.DateTimeFormat(config.locale === "en" ? "en-US" : "es", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })
        .format(new Date(`${date}T12:00:00Z`))
        .replace(/\./g, "");
    const total = recorded.reduce((a, r) => a + (r.transaction.kind === "expense" ? r.transaction.amount : 0), 0);
    const markdown =
      recorded.length === 1
        ? [
            `💸 **${recorded[0]!.transaction.description}** ${t("registrado", "recorded")}: **${fmt(recorded[0]!.transaction.amount)}** · #${recorded[0]!.transaction.number}`,
            `🗓 ${t("Próxima vez", "Next time")}: ${day(recorded[0]!.recurring.nextOn)}`,
            "",
            t(
              `👉 Si no se pagó, dime «anula el movimiento #${recorded[0]!.transaction.number}».`,
              `👉 If it was not paid, tell me "void movement #${recorded[0]!.transaction.number}".`,
            ),
          ]
        : [
            `💸 **${t("Gastos fijos registrados", "Fixed expenses recorded")}** · ${fmt(total)}`,
            "",
            `| ${t("Gasto", "Expense")} | # | ${t("Monto", "Amount")} |`,
            "|:--|--:|--:|",
            ...recorded.map((r) => `| ${r.transaction.description} | ${r.transaction.number} | ${fmt(r.transaction.amount)} |`),
            "",
            t("👉 Si alguno no se pagó, dime «anula el movimiento #N».", `👉 If one was not paid, tell me "void movement #N".`),
          ];
    await sendRich(config.ownerChatId, markdown.join("\n"));
  },
});
