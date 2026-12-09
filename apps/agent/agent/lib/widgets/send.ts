import { callBot } from "../bot.ts";
import { core } from "../core.ts";
import { t } from "../locale.ts";
import { briefingState, chartState, encodeState, panelState, posState, type ChartKind } from "./data.ts";
import { briefingMarkdown, chartMarkdown, panelHtml, quickSaleMarkdown, sendRich } from "./fallback.ts";
import { WIDGET_HTML, type WidgetKind } from "./html.ts";

/** Lo que quedó en el chat: el widget, o el mensaje de texto que lo reemplaza si Telegram no aceptó el widget. */
export type Sent = { messageId: number; widget: boolean };

function refused(kind: string, error: unknown) {
  console.warn(`[widgets] ${kind} widget refused, sending text instead: ${error instanceof Error ? error.message : String(error)}`);
}

async function sendFallback(chatId: string, markdown: string): Promise<Sent> {
  const messageId = await sendRich(chatId, markdown);
  if (messageId === null) throw new Error("Telegram rejected the text message too");
  return { messageId, widget: false };
}

type SendOptions = {
  caption?: string;
  /** Lo que el bot necesita guardar para atender los pedidos del widget (no viaja al chat). */
  store?: Record<string, unknown>;
  replyMarkup?: Record<string, unknown>;
};

/** Envía un widget y guarda su estado. Si Telegram lo rechaza, lanza un error con el motivo (para mostrarlo y verlo en los logs). */
export async function sendWidget(chatId: string, kind: WidgetKind, state: Record<string, unknown>, options: SendOptions = {}): Promise<number> {
  const sent = await callBot<{ message_id: number }>("sendWidget", {
    chat_id: chatId,
    html: WIDGET_HTML[kind],
    chat_data: encodeState(state),
    allow_queries: true,
    ...(options.caption ? { caption: options.caption } : {}),
    ...(options.replyMarkup ? { reply_markup: options.replyMarkup } : {}),
  });
  if (!sent.ok) throw new Error(`Telegram rejected the ${kind} widget: ${sent.description}`);
  const messageId = sent.result.message_id;
  await core().setup.saveWidget({ messageId: String(messageId), chatId, kind, data: { ...(options.store ?? {}), state } });
  return messageId;
}

/** Cambia el estado de un widget ya enviado (Telegram lo redibuja al instante). */
export async function updateWidget(chatId: string, messageId: number | string, kind: string, state: Record<string, unknown>, store: Record<string, unknown> = {}) {
  const result = await callBot("editMessageWidgetData", { chat_id: chatId, message_id: Number(messageId), chat_data: encodeState(state) });
  if (result.ok) {
    await core().setup.saveWidget({ messageId: String(messageId), chatId, kind, data: { ...store, state } });
  } else if (/not found|can't be edited|MESSAGE_ID_INVALID/i.test(result.description)) {
    await core().setup.deleteWidget(chatId, String(messageId));
  }
  return result.ok;
}

// ---------- Widgets listos para usar ----------

export async function sendChart(chatId: string, kind: ChartKind = "d", range = 30): Promise<Sent> {
  const state = await chartState(kind, range);
  try {
    const messageId = await sendWidget(chatId, "chart", state, { caption: t("📈 Tus gráficos: toca las pestañas y las barras.", "📈 Your charts: tap the tabs and the bars.") });
    return { messageId, widget: true };
  } catch (error) {
    refused("chart", error);
    return sendFallback(chatId, await chartMarkdown(state));
  }
}

export async function sendQuickSale(chatId: string): Promise<Sent | null> {
  const { state, variantIds, methods, names } = await posState();
  if (variantIds.length === 0) return null;
  try {
    const messageId = await sendWidget(chatId, "pos", state, {
      caption: t("🧾 Caja rápida: toca los productos y cobra.", "🧾 Quick sale: tap the products and charge."),
      store: { variantIds, methods },
    });
    return { messageId, widget: true };
  } catch (error) {
    refused("pos", error);
    return sendFallback(chatId, await quickSaleMarkdown(state, names));
  }
}

export async function sendBriefing(chatId: string) {
  const { state, details } = await briefingState();
  let sent: Sent;
  try {
    sent = { messageId: await sendWidget(chatId, "briefing", state, { caption: t("☀️ Tu resumen de la mañana", "☀️ Your morning briefing") }), widget: true };
  } catch (error) {
    refused("briefing", error);
    sent = await sendFallback(chatId, await briefingMarkdown(state));
  }
  return { ...sent, state, details };
}

// ---------- Panel "Hoy" fijado ----------

let lastPanelJson = "";
let refreshTimer: NodeJS.Timeout | undefined;

/** Panel en texto: lo usa el chat cuando Telegram no acepta widgets. Se edita igual que el widget. */
const PANEL_TEXT = "panel-text";

/** Envía el panel, lo fija arriba del chat y desfija el anterior. Si Telegram no acepta el widget, fija un mensaje de texto. */
export async function pinPanel(chatId: string): Promise<Sent> {
  const previous = (await core().setup.latestWidget(chatId, "panel")) ?? (await core().setup.latestWidget(chatId, PANEL_TEXT));
  const state = await panelState();
  let sent: Sent;
  try {
    const messageId = await sendWidget(chatId, "panel", state, {
      caption: t("📌 Tu panel de hoy: se actualiza solo con cada venta.", "📌 Today's panel: it updates itself with every sale."),
    });
    sent = { messageId, widget: true };
  } catch (error) {
    refused("panel", error);
    const text = await callBot<{ message_id: number }>("sendMessage", { chat_id: chatId, text: await panelHtml(state), parse_mode: "HTML", disable_notification: true });
    if (!text.ok) throw new Error(`Telegram rejected the panel: ${text.description}`);
    sent = { messageId: text.result.message_id, widget: false };
    await core().setup.saveWidget({ messageId: String(sent.messageId), chatId, kind: PANEL_TEXT, data: { state } });
  }
  lastPanelJson = JSON.stringify({ ...state, u: "" });
  await callBot("pinChatMessage", { chat_id: chatId, message_id: sent.messageId, disable_notification: true });
  if (previous) {
    await callBot("unpinChatMessage", { chat_id: chatId, message_id: Number(previous.messageId) });
    await core().setup.deleteWidget(chatId, previous.messageId);
  }
  return sent;
}

async function updatePanelText(chatId: string, messageId: string, state: Awaited<ReturnType<typeof panelState>>) {
  const result = await callBot("editMessageText", { chat_id: chatId, message_id: Number(messageId), text: await panelHtml(state), parse_mode: "HTML" });
  if (result.ok || /not modified/i.test(result.description)) {
    await core().setup.saveWidget({ messageId, chatId, kind: PANEL_TEXT, data: { state } });
  } else if (/not found|can't be edited|MESSAGE_ID_INVALID/i.test(result.description)) {
    await core().setup.deleteWidget(chatId, messageId);
  }
}

/** Recalcula el panel fijado y lo actualiza si cambió algo. */
export async function refreshPanel(force = false) {
  try {
    const config = await core().setup.getBusiness();
    if (!config?.modules.includes("sales")) return;
    // Cada usuario permitido puede tener su propio panel fijado: se actualizan todos.
    const panels = await core().setup.latestWidgets("panel");
    const textPanels = await core().setup.latestWidgets(PANEL_TEXT);
    if (panels.length === 0 && textPanels.length === 0) return;
    const state = await panelState();
    // La hora de actualización cambia siempre: se compara sin ella.
    const comparable = JSON.stringify({ ...state, u: "" });
    if (!force && comparable === lastPanelJson) return;
    lastPanelJson = comparable;
    for (const panel of panels) await updateWidget(panel.chatId, panel.messageId, "panel", state);
    for (const panel of textPanels) await updatePanelText(panel.chatId, panel.messageId, state);
  } catch (error) {
    console.warn("[panel] refresh failed", error);
  }
}

/** Agrupa varios cambios seguidos (una venta publica varios eventos) en una sola actualización. */
export function schedulePanelRefresh(delayMs = 1200) {
  if (refreshTimer) clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    refreshTimer = undefined;
    void refreshPanel();
  }, delayMs);
}
