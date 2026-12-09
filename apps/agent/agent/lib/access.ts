/** Usuarios de Telegram que pueden usar el bot (ALLOWED_TELEGRAM_IDS, separados por coma). */
export const allowedTelegramIds = new Set(
  (process.env.ALLOWED_TELEGRAM_IDS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
);
