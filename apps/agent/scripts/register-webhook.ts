/**
 * Deja el bot de Telegram listo (idempotente). Lo llama el entrypoint del contenedor; también sirve a mano:
 *   TELEGRAM_WEBHOOK_BASE_URL=https://agente.midominio.com node scripts/register-webhook.ts
 *
 * - Webhook hacia /eve/v1/tg/updates (mensajes, botones y pedidos de los widgets).
 * - Comandos del menú (/panel, /caja, /graficos, /pedido) en español e inglés.
 * - Botón "Panel" junto al campo de texto que abre el dashboard como Mini App (si hay DASHBOARD_URL).
 *
 * La URL base sale de TELEGRAM_WEBHOOK_BASE_URL o, en Coolify, del dominio asignado al servicio.
 */
const token = process.env.TELEGRAM_BOT_TOKEN;
const secret = process.env.TELEGRAM_WEBHOOK_SECRET_TOKEN;
const apiBase = (process.env.TELEGRAM_API_BASE_URL ?? "https://api.telegram.org").replace(/\/$/, "");
const fqdn = process.env.SERVICE_FQDN_AGENT_3000 ?? process.env.SERVICE_FQDN_AGENT;
const base =
  process.env.TELEGRAM_WEBHOOK_BASE_URL ||
  process.env.SERVICE_URL_AGENT_3000 ||
  process.env.SERVICE_URL_AGENT ||
  (fqdn ? `https://${fqdn.replace(/^https?:\/\//, "")}` : undefined);

if (!token || !secret || !base) {
  console.log("[webhook] skipped: needs TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET_TOKEN and a public base URL.");
  process.exit(0);
}

/**
 * Coolify puede incluir el puerto interno del contenedor (":3000") en el dominio; el proxy publica en 443.
 * Telegram solo acepta webhooks en 443, 80, 88 u 8443, y las Mini Apps solo por https sin puerto raro.
 */
function publicOrigin(value: string): string {
  const url = new URL(value.split(",")[0]!.trim());
  if (url.port && !["80", "88", "443", "8443"].includes(url.port)) url.port = "";
  return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
}

const url = `${publicOrigin(base)}/eve/v1/tg/updates`;
const api = (method: string, body?: object) =>
  fetch(`${apiBase}/bot${token}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body ?? {}),
    signal: AbortSignal.timeout(15_000),
  }).then((r) => r.json() as Promise<{ ok: boolean; description?: string; result?: any }>);

try {
  const result = await api("setWebhook", {
    url,
    secret_token: secret,
    allowed_updates: ["message", "callback_query", "widget_query"],
  });
  if (!result.ok) throw new Error(result.description ?? "setWebhook failed");
  const info = await api("getWebhookInfo");
  console.log(`[webhook] Telegram → ${info.result?.url} (pending updates: ${info.result?.pending_update_count ?? 0})`);
} catch (error) {
  // No bloquea el arranque: el agente sigue sirviendo y el webhook se puede registrar a mano.
  console.error(`[webhook] could not register ${url}: ${error instanceof Error ? error.message : error}`);
}

const commands = {
  es: [
    { command: "panel", description: "📌 Fijar el panel de hoy" },
    { command: "caja", description: "🧾 Caja rápida para vender con toques" },
    { command: "graficos", description: "📈 Gráficos de ventas" },
    { command: "pedido", description: "📦 Qué reponer y cuánto pedir" },
  ],
  en: [
    { command: "panel", description: "📌 Pin today's panel" },
    { command: "caja", description: "🧾 Quick sale register" },
    { command: "graficos", description: "📈 Sales charts" },
    { command: "pedido", description: "📦 What to restock and how much" },
  ],
};

try {
  await api("setMyCommands", { commands: commands.en });
  await api("setMyCommands", { commands: commands.es, language_code: "es" });
} catch (error) {
  console.error(`[webhook] could not set commands: ${error instanceof Error ? error.message : error}`);
}

// Mini App: el dashboard dentro de Telegram, con login por initData (sin contraseña).
const dashboard = process.env.DASHBOARD_URL;
if (dashboard) {
  try {
    const appUrl = `${publicOrigin(dashboard)}/tg`;
    const r = await api("setChatMenuButton", { menu_button: { type: "web_app", text: "Panel", web_app: { url: appUrl } } });
    console.log(r.ok ? `[webhook] menu button → ${appUrl}` : `[webhook] menu button failed: ${r.description}`);
  } catch (error) {
    console.error(`[webhook] could not set the menu button: ${error instanceof Error ? error.message : error}`);
  }
}

export {};
