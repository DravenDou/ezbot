import { createHmac, timingSafeEqual } from "node:crypto";

export type TelegramUser = { id: number; first_name?: string; language_code?: string };

/**
 * Valida el initData que Telegram entrega a una Mini App (firma HMAC con una clave derivada del token del bot).
 * Devuelve el usuario si la firma es válida y no es más vieja que maxAgeSeconds; si no, null.
 * https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
 */
export function verifyInitData(initData: string, botToken: string, maxAgeSeconds = 24 * 60 * 60, now = Date.now()): TelegramUser | null {
  const params = new URLSearchParams(initData);
  const hash = params.get("hash");
  if (!hash || !/^[0-9a-f]{64}$/.test(hash)) return null;
  params.delete("hash");
  const check = [...params.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join("\n");
  const key = createHmac("sha256", "WebAppData").update(botToken).digest();
  const expected = createHmac("sha256", key).update(check).digest();
  if (!timingSafeEqual(expected, Buffer.from(hash, "hex"))) return null;
  const authDate = Number(params.get("auth_date"));
  if (!Number.isFinite(authDate) || now / 1000 - authDate > maxAgeSeconds) return null;
  try {
    const user = JSON.parse(params.get("user") ?? "null") as TelegramUser | null;
    return user && Number.isSafeInteger(user.id) ? user : null;
  } catch {
    return null;
  }
}

/** Mismos IDs que el agente: solo el dueño (o quienes estén en ALLOWED_TELEGRAM_IDS) entra al panel. */
export function isAllowedTelegramUser(id: number): boolean {
  const allowed = (process.env.ALLOWED_TELEGRAM_IDS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  return allowed.includes(String(id));
}
