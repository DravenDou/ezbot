import { randomInt } from "node:crypto";
import type { TelegramChannelEvents, TelegramFetch, TelegramHandle } from "eve/channels/telegram";
import { t } from "./locale.ts";

/**
 * Chat "vivo" sobre los eventos del canal de eve:
 * - borradores (sendRichMessageDraft): "Pensando…", el paso en curso y el texto mientras se genera;
 * - respuesta final como mensaje enriquecido (sendRichMessage, Markdown con tablas), con texto plano de respaldo;
 * - reacciones al mensaje del usuario (👀 al recibirlo, 👍 si cambió datos);
 * - botones de aprobación con color y en el idioma del negocio (reescribiendo la llamada a la Bot API).
 */

type Turn = {
  chatId: string;
  threadId?: number;
  draftId: number;
  parts: Map<string, string>;
  currentPart?: string;
  status?: string;
  lastDraftAt: number;
  timer?: NodeJS.Timeout;
  /** Borrador en vuelo (si lo hay). */
  inflight?: Promise<void>;
  closed: boolean;
  wrote: boolean;
  /** callId → nombre de la herramienta, para saber en call.settled si cambió datos. */
  calls: Map<string, string>;
};

const turns = new Map<string, Turn>();
/** Último mensaje del usuario por chat, para reaccionar a él (eve no lo expone en los eventos). */
const lastUserMessage = new Map<string, number>();
/** Si Telegram rechaza los borradores enriquecidos (cliente o servidor antiguo), se usan borradores de texto. */
let richDrafts = true;
let drafts = true;

const DRAFT_INTERVAL_MS = 450;

/** Herramientas que cambian datos: si alguna termina bien, el mensaje del usuario recibe 👍. */
const WRITE_TOOLS = new Set([
  "record_sale",
  "void_sale",
  "record_purchase",
  "void_purchase",
  "record_transaction",
  "void_transaction",
  "create_products",
  "add_product_variants",
  "update_product",
  "update_variant",
  "adjust_stock",
  "apply_business_template",
  "create_category",
  "update_category",
  "add_custom_field",
  "add_field_option",
  "add_list_value",
  "set_module",
  "update_business_settings",
]);

function toolStatus(name: string): string {
  const labels: Record<string, [string, string]> = {
    search_products: ["🔎 Buscando productos…", "🔎 Looking up products…"],
    list_inventory: ["📦 Revisando el inventario…", "📦 Checking the inventory…"],
    low_stock_report: ["📦 Revisando qué falta…", "📦 Checking what is running low…"],
    record_sale: ["🧾 Registrando la venta…", "🧾 Recording the sale…"],
    void_sale: ["↩️ Anulando la venta…", "↩️ Voiding the sale…"],
    record_purchase: ["📥 Cargando la factura…", "📥 Recording the invoice…"],
    void_purchase: ["↩️ Anulando la compra…", "↩️ Voiding the purchase…"],
    sales_report: ["📊 Calculando tus ventas…", "📊 Crunching your sales…"],
    finance_summary: ["📊 Calculando tus finanzas…", "📊 Crunching your finances…"],
    business_insights: ["🧠 Analizando tu negocio…", "🧠 Analyzing your business…"],
    show_chart: ["📈 Armando el gráfico…", "📈 Building the chart…"],
    open_quick_sale: ["🧾 Abriendo la caja rápida…", "🧾 Opening the quick register…"],
    pin_live_panel: ["📌 Fijando tu panel…", "📌 Pinning your panel…"],
    create_products: ["📦 Preparando los productos…", "📦 Preparing the products…"],
    adjust_stock: ["📦 Ajustando el stock…", "📦 Adjusting stock…"],
    record_transaction: ["💵 Registrando el movimiento…", "💵 Recording the transaction…"],
    preview_business_template: ["🏪 Preparando tu negocio…", "🏪 Preparing your business…"],
    apply_business_template: ["🏪 Armando tu negocio…", "🏪 Setting up your business…"],
    read_file: ["👀 Leyendo la imagen…", "👀 Reading the image…"],
  };
  const pair = labels[name];
  return pair ? t(pair[0], pair[1]) : t("⚙️ Trabajando…", "⚙️ Working…");
}

/** Markdown del modelo listo para un mensaje enriquecido: `$` es fórmula en Telegram, así que se escapa. */
export function richMarkdown(text: string): string {
  // En Markdown un salto simple une las líneas en un solo párrafo. El modelo escribe pensando en el chat:
  // cada línea suya debe verse en su propia línea, y "•" debe ser una lista de verdad.
  const lines = text.replace(/\r/g, "").trim().split("\n");
  const block = /^\s*([-*+]\s|\d+[.)]\s|#{1,6}\s|>|\||```)/;
  const out: string[] = [];
  let fence = false;
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i]!;
    if (/^\s*```/.test(line)) fence = !fence;
    else if (!fence) line = line.replace(/^(\s*)[•·▪●◦]\s*/, "$1- ").replace(/(?<!\\)\$/g, "\\$");
    out.push(line);
    const next = lines[i + 1];
    if (!fence && next !== undefined && line.trim() && next.trim() && !block.test(next.replace(/^(\s*)[•·▪●◦]\s*/, "$1- "))) out.push("");
  }
  return out.join("\n");
}

/** Versión en texto plano para el respaldo (sin asteriscos ni almohadillas). */
export function plainText(text: string): string {
  return text
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/__(.+?)__/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/^\|?\s*:?-{3,}.*$/gm, "")
    .replace(/^\|(.+)\|\s*$/gm, (_, row: string) => row.split("|").map((c) => c.trim()).join(" · "))
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function threadOf(tg: TelegramHandle): { message_thread_id: number } | Record<string, never> {
  return tg.messageThreadId ? { message_thread_id: tg.messageThreadId } : {};
}

function turnOf(event: { scope?: { turnId?: string } }): Turn | undefined {
  const id = event.scope?.turnId;
  return id ? turns.get(id) : undefined;
}

async function pushDraft(tg: TelegramHandle, turn: Turn) {
  if (!drafts || turn.closed) return;
  turn.lastDraftAt = Date.now();
  const partText = turn.currentPart ? (turn.parts.get(turn.currentPart) ?? "") : "";
  const body = [partText, turn.status ? `_${turn.status}_` : ""].filter(Boolean).join("\n\n");
  const base = { chat_id: tg.chatId, draft_id: turn.draftId, ...threadOf(tg) };
  if (richDrafts) {
    const r = await tg.request("sendRichMessageDraft", { ...base, rich_message: { markdown: richMarkdown(body) || " " } });
    if (r.ok) return;
    richDrafts = false;
  }
  const r = await tg.request("sendMessageDraft", { ...base, text: plainText(body.replace(/^_|_$/gm, "")) });
  if (!r.ok) drafts = false;
}

function scheduleDraft(tg: TelegramHandle, turn: Turn) {
  if (turn.closed || turn.timer) return;
  const wait = Math.max(0, DRAFT_INTERVAL_MS - (Date.now() - turn.lastDraftAt));
  turn.timer = setTimeout(() => {
    turn.timer = undefined;
    // Se guarda la promesa: el mensaje final espera a que termine, así un borrador nunca llega después.
    turn.inflight = pushDraft(tg, turn).catch(() => {});
  }, wait);
}

function closeTurn(turn: Turn) {
  turn.closed = true;
  if (turn.timer) clearTimeout(turn.timer);
  turn.timer = undefined;
}

/** Cierra los borradores de un chat cuando el bot manda un mensaje propio (por ejemplo los botones de aprobación). */
function closeChatDrafts(chatId: string) {
  for (const turn of turns.values()) if (turn.chatId === chatId) closeTurn(turn);
}

export async function react(tg: Pick<TelegramHandle, "request">, chatId: string, messageId: number, emoji: string | null) {
  await tg.request("setMessageReaction", {
    chat_id: chatId,
    message_id: messageId,
    reaction: emoji ? [{ type: "emoji", emoji }] : [],
  });
}

/** Lo llama onMessage: recuerda el mensaje y le pone 👀 al instante. */
export function acknowledge(tg: TelegramHandle, chatId: string, messageId: number) {
  lastUserMessage.set(chatId, messageId);
  void react(tg, chatId, messageId, "👀").catch(() => {});
}

export const liveChatEvents: TelegramChannelEvents = {
  "turn.started": async (event, ctx) => {
    const tg = ctx.channel.telegram;
    const turn: Turn = {
      chatId: tg.chatId,
      draftId: randomInt(1, 2 ** 31 - 1),
      parts: new Map(),
      lastDraftAt: 0,
      closed: false,
      wrote: false,
      calls: new Map(),
    };
    turns.set(event.data.turnId, turn);
    await tg.startTyping();
    // Texto vacío: Telegram muestra su "Pensando…" nativo hasta que llegue el primer paso o texto.
    if (drafts) {
      const r = await tg.request("sendMessageDraft", { chat_id: tg.chatId, draft_id: turn.draftId, text: "", ...threadOf(tg) });
      if (!r.ok) drafts = false;
    }
  },

  "content.delta": async (event, ctx) => {
    const turn = turnOf(event);
    if (!turn || turn.closed) return;
    const { partId, delta, kind } = event.data as { partId: string; delta: string; kind?: string };
    if (kind && kind !== "text") return;
    turn.parts.set(partId, (turn.parts.get(partId) ?? "") + delta);
    turn.currentPart = partId;
    turn.status = undefined;
    scheduleDraft(ctx.channel.telegram, turn);
  },

  "call.requested": async (event, ctx) => {
    const tg = ctx.channel.telegram;
    const data = event.data as { callId: string; capability: { name: string; hidden?: boolean }; owner?: { callId?: string } };
    if (data.owner && "callId" in data.owner) return;
    await tg.startTyping();
    const turn = turnOf(event);
    if (turn) turn.calls.set(data.callId, data.capability.name);
    if (!turn || turn.closed || data.capability.hidden) return;
    // El texto previo a la herramienta (narración) se reemplaza por el paso en curso.
    turn.currentPart = undefined;
    turn.status = toolStatus(data.capability.name);
    scheduleDraft(tg, turn);
  },

  "call.settled": async (event) => {
    const turn = turnOf(event);
    if (!turn) return;
    const data = event.data as { callId: string; outcome: string; output?: unknown };
    const name = turn.calls.get(data.callId) ?? "";
    const output = data.output as { ok?: boolean } | undefined;
    if (data.outcome === "completed" && output?.ok !== false && WRITE_TOOLS.has(name)) turn.wrote = true;
  },

  "content.completed": async (event, ctx) => {
    const data = event.data as { kind: string; phase?: string; value?: unknown };
    if (data.kind !== "text" || data.phase !== "reply" || typeof data.value !== "string" || !data.value.trim()) return;
    const tg = ctx.channel.telegram;
    const turn = turnOf(event);
    if (turn) {
      closeTurn(turn);
      await turn.inflight;
    }
    const sent = await tg.request("sendRichMessage", {
      chat_id: tg.chatId,
      ...threadOf(tg),
      rich_message: { markdown: richMarkdown(data.value) },
    });
    if (!sent.ok) await tg.post(plainText(data.value));
  },

  "turn.settled": async (event, ctx) => {
    const tg = ctx.channel.telegram;
    const turn = turns.get(event.data.turnId);
    if (turn) closeTurn(turn);
    turns.delete(event.data.turnId);
    if (event.data.outcome === "failed") {
      await tg.post(t("Tuve un problema con tu mensaje. Inténtalo de nuevo en un momento.", "I hit a problem with your message. Please try again in a moment."));
    }
    const messageId = lastUserMessage.get(tg.chatId);
    if (messageId !== undefined) {
      lastUserMessage.delete(tg.chatId);
      await react(tg, tg.chatId, messageId, turn?.wrote && event.data.outcome === "completed" ? "👍" : null).catch(() => {});
    }
  },
};

type Button = { text?: string; style?: string; [key: string]: unknown };

function restyleKeyboard(markup: { inline_keyboard?: Button[][] } | undefined) {
  if (!markup?.inline_keyboard) return;
  for (const row of markup.inline_keyboard) {
    for (const button of row) {
      const text = String(button.text ?? "");
      if (text === "Approve") {
        button.text = t("✅ Aprobar", "✅ Approve");
        button.style = "success";
      } else if (text === "Deny") {
        button.text = t("Cancelar", "Cancel");
        button.style = "danger";
      } else if (/\s*\((Recommended|Recomendad[oa])\)\s*$/i.test(text)) {
        button.text = text.replace(/\s*\((Recommended|Recomendad[oa])\)\s*$/i, "");
        button.style = "primary";
      }
    }
  }
}

/** Traduce la línea que eve agrega al mensaje de aprobación cuando se responde. */
function translateResolved(text: string): string {
  const idx = text.lastIndexOf("\n\n");
  if (idx < 0) return text;
  const head = text.slice(0, idx);
  const tail = text.slice(idx + 2);
  let out = tail;
  if (/^Approved\b/.test(tail)) out = t("✅ Aprobado", "✅ Approved");
  else if (/^Cancelled\b/.test(tail)) out = t("✖️ Cancelado", "✖️ Cancelled");
  else if (/^No longer needed$/.test(tail)) out = t("Ya no hace falta", "No longer needed");
  else {
    const m = /^Answered(?: by [^:]+)?: (.+)$/s.exec(tail);
    if (m) out = `→ ${m[1]!.replace(/\s*\((Recommended|Recomendad[oa])\)\s*$/i, "")}`;
  }
  return `${head}\n\n${out}`;
}

/**
 * Transporte de la Bot API del canal: retoca botones y textos de eve antes de enviarlos.
 * Todas las llamadas del canal pasan por aquí (sendMessage, editMessageText, getFile…).
 */
export const liveChatFetch: TelegramFetch = async (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const method = url.slice(url.lastIndexOf("/") + 1);
  if (init && typeof init.body === "string" && (method === "sendMessage" || method === "editMessageText" || method === "editMessageReplyMarkup")) {
    try {
      const body = JSON.parse(init.body) as { chat_id?: string | number; text?: string; reply_markup?: { inline_keyboard?: Button[][] } };
      restyleKeyboard(body.reply_markup);
      if (method === "editMessageText" && typeof body.text === "string") body.text = translateResolved(body.text);
      if (method === "sendMessage" && body.chat_id !== undefined) closeChatDrafts(String(body.chat_id));
      init = { ...init, body: JSON.stringify(body) };
    } catch {
      // Cuerpo no JSON: se envía tal cual.
    }
  }
  return fetch(input, init);
};
