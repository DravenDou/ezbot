/**
 * Diagnóstico: prueba qué acepta Telegram al enviar widgets a tu chat privado con el bot.
 *   node scripts/widget-probe.ts [chat_id]
 * Usa TELEGRAM_BOT_TOKEN y, si no le pasas el chat, el primer id de ALLOWED_TELEGRAM_IDS que no sea el del bot.
 * Los mensajes de prueba que sí lleguen se borran al final.
 */
import { WIDGET_HTML } from "../agent/lib/widgets/html.ts";

const token = process.env.TELEGRAM_BOT_TOKEN;
// El id del propio bot (antes de ":" en el token) no sirve: un bot no puede escribirse a sí mismo.
const botId = token?.split(":")[0];
const chatId =
  process.argv[2] ??
  process.env.ALLOWED_TELEGRAM_IDS?.split(",")
    .map((id) => id.trim())
    .find((id) => id && id !== botId);
if (!token || !chatId) {
  console.error("Needs TELEGRAM_BOT_TOKEN and a chat id (argument or ALLOWED_TELEGRAM_IDS).");
  process.exit(1);
}
const base = (process.env.TELEGRAM_API_BASE_URL ?? "https://api.telegram.org").replace(/\/$/, "");

async function call(method: string, body: Record<string, unknown> = {}) {
  const response = await fetch(`${base}/bot${token}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return (await response.json()) as { ok: boolean; result?: any; description?: string };
}

const me = await call("getMe");
console.log(`bot: ${me.ok ? `@${me.result.username}` : me.description}`);
const chat = await call("getChat", { chat_id: chatId });
console.log(`chat: ${chat.ok ? `${chat.result.type}` : chat.description}`);

const panelState = JSON.stringify({ l: "es-BO", c: "Bs", d: "2026-12-08", s: 0, q: 0, g: null, y: 0, h: Array(24).fill(0), k: 0, u: "12:00", o: 12 });
const tries: [string, Record<string, unknown>][] = [
  ["minimal widget", { html: "<b>ezbot widget test</b>" }],
  ["with allow_queries", { html: "<b>ezbot widget test</b>", allow_queries: true }],
  ["with chat_data", { html: "<b>ezbot widget test</b>", chat_data: "{}" }],
  ["with width/height", { html: "<b>ezbot widget test</b>", width: 300, height: 100 }],
  ["real panel widget", { html: WIDGET_HTML.panel, chat_data: panelState, allow_queries: true, caption: "ezbot widget test" }],
];

const sent: number[] = [];
for (const [name, params] of tries) {
  const result = await call("sendWidget", { chat_id: chatId, disable_notification: true, ...params });
  console.log(`${result.ok ? "✔" : "✘"} ${name}${result.ok ? "" : `: ${result.description}`}`);
  if (result.ok) sent.push(result.result.message_id);
}
for (const id of sent) await call("deleteMessage", { chat_id: chatId, message_id: id });
