/**
 * Registra el webhook de Telegram apuntando a este agente (idempotente).
 * Lo llama el entrypoint del contenedor; también sirve a mano:
 *   TELEGRAM_WEBHOOK_BASE_URL=https://agente.midominio.com node scripts/register-webhook.ts
 *
 * La URL base sale de TELEGRAM_WEBHOOK_BASE_URL o, en Coolify, del dominio asignado al servicio.
 */
const token = process.env.TELEGRAM_BOT_TOKEN;
const secret = process.env.TELEGRAM_WEBHOOK_SECRET_TOKEN;
const fqdn = process.env.SERVICE_FQDN_AGENT_3000 ?? process.env.SERVICE_FQDN_AGENT;
const base =
  process.env.TELEGRAM_WEBHOOK_BASE_URL ??
  process.env.SERVICE_URL_AGENT_3000 ??
  process.env.SERVICE_URL_AGENT ??
  (fqdn ? `https://${fqdn.replace(/^https?:\/\//, "")}` : undefined);

if (!token || !secret || !base) {
  console.log("[webhook] skipped: needs TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET_TOKEN and a public base URL.");
  process.exit(0);
}

// Coolify puede incluir el puerto interno del contenedor (":3000") en el dominio; el proxy publica en 443
// y Telegram solo acepta webhooks en 443, 80, 88 u 8443.
const publicUrl = new URL(base.split(",")[0]!.trim());
if (publicUrl.port && !["80", "88", "443", "8443"].includes(publicUrl.port)) publicUrl.port = "";
const url = `${publicUrl.origin}${publicUrl.pathname.replace(/\/+$/, "")}/eve/v1/telegram`;
const api = (method: string, body?: object) =>
  fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body ?? {}),
    signal: AbortSignal.timeout(15_000),
  }).then((r) => r.json() as Promise<{ ok: boolean; description?: string; result?: any }>);

try {
  const result = await api("setWebhook", { url, secret_token: secret, allowed_updates: ["message", "callback_query"] });
  if (!result.ok) throw new Error(result.description ?? "setWebhook failed");
  const info = await api("getWebhookInfo");
  console.log(`[webhook] Telegram → ${info.result?.url} (pending updates: ${info.result?.pending_update_count ?? 0})`);
} catch (error) {
  // No bloquea el arranque: el agente sigue sirviendo y el webhook se puede registrar a mano.
  console.error(`[webhook] could not register ${url}: ${error instanceof Error ? error.message : error}`);
}

export {};
