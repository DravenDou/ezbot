import { defineSchedule } from "eve/schedules";
import { core } from "../lib/core.ts";

/** Una vez al día: borra del historial buscable los mensajes más viejos que HISTORY_RETENTION_DAYS (365; 0 = nunca). */
export default defineSchedule({
  cron: "30 7 * * *",
  timezone: "UTC",
  async run() {
    const days = Number(process.env.HISTORY_RETENTION_DAYS ?? 365);
    if (!Number.isFinite(days) || days <= 0) return;
    const { deleted } = await core().history.purgeMessages(days);
    if (deleted > 0) console.info(`[history] purged ${deleted} messages older than ${days} days`);
  },
});
