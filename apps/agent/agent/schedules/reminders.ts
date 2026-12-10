import { defineSchedule } from "eve/schedules";
import { refreshLocale } from "../lib/locale.ts";
import { sendDueReminders } from "../lib/reminders.ts";

/** Cada minuto: manda los avisos de pendientes que ya tocan, con botones ✅ Hecho y ⏰ +1 hora. */
export default defineSchedule({
  cron: "* * * * *",
  timezone: "UTC",
  async run() {
    await refreshLocale();
    await sendDueReminders();
  },
});
