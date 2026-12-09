import { callBot } from "../bot.ts";
import { core } from "../core.ts";
import { t } from "../locale.ts";
import { briefingState, chartState, encodeState, panelState, posState, type ChartKind } from "./data.ts";
import { WIDGET_HTML, type WidgetKind } from "./html.ts";

type SendOptions = {
  caption?: string;
  /** Lo que el bot necesita guardar para atender los pedidos del widget (no viaja al chat). */
  store?: Record<string, unknown>;
  replyMarkup?: Record<string, unknown>;
};

/** Envía un widget al chat y lo registra. Devuelve el message_id o null si Telegram lo rechazó. */
export async function sendWidget(chatId: string, kind: WidgetKind, state: Record<string, unknown>, options: SendOptions = {}): Promise<number | null> {
  const sent = await callBot<{ message_id: number }>("sendWidget", {
    chat_id: chatId,
    html: WIDGET_HTML[kind],
    chat_data: encodeState(state),
    allow_queries: true,
    width: 0,
    height: 0,
    ...(options.caption ? { caption: options.caption } : {}),
    ...(options.replyMarkup ? { reply_markup: options.replyMarkup } : {}),
  });
  if (!sent.ok) return null;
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

export async function sendChart(chatId: string, kind: ChartKind = "d", range = 30) {
  const state = await chartState(kind, range);
  return sendWidget(chatId, "chart", state, { caption: t("📈 Tus gráficos: toca las pestañas y las barras.", "📈 Your charts: tap the tabs and the bars.") });
}

export async function sendQuickSale(chatId: string) {
  const { state, variantIds, methods } = await posState();
  if (variantIds.length === 0) return null;
  return sendWidget(chatId, "pos", state, {
    caption: t("🧾 Caja rápida: toca los productos y cobra.", "🧾 Quick sale: tap the products and charge."),
    store: { variantIds, methods },
  });
}

export async function sendBriefing(chatId: string) {
  const { state, details } = await briefingState();
  const id = await sendWidget(chatId, "briefing", state, { caption: t("☀️ Tu resumen de la mañana", "☀️ Your morning briefing") });
  return { messageId: id, state, details };
}

// ---------- Panel "Hoy" fijado ----------

let lastPanelJson = "";
let refreshTimer: NodeJS.Timeout | undefined;

/** Envía el panel, lo fija arriba del chat y desfija el anterior. */
export async function pinPanel(chatId: string) {
  const previous = await core().setup.latestWidget(chatId, "panel");
  const state = await panelState();
  const messageId = await sendWidget(chatId, "panel", state, {
    caption: t("📌 Tu panel de hoy: se actualiza solo con cada venta.", "📌 Today's panel: it updates itself with every sale."),
  });
  if (messageId === null) return null;
  lastPanelJson = JSON.stringify({ ...state, u: "" });
  await callBot("pinChatMessage", { chat_id: chatId, message_id: messageId, disable_notification: true });
  if (previous) {
    await callBot("unpinChatMessage", { chat_id: chatId, message_id: Number(previous.messageId) });
    await core().setup.deleteWidget(chatId, previous.messageId);
  }
  return messageId;
}

/** Recalcula el panel fijado y lo actualiza si cambió algo. */
export async function refreshPanel(force = false) {
  try {
    const config = await core().setup.getBusiness();
    if (!config?.modules.includes("sales")) return;
    // Cada usuario permitido puede tener su propio panel fijado: se actualizan todos.
    const panels = await core().setup.latestWidgets("panel");
    if (panels.length === 0) return;
    const state = await panelState();
    // La hora de actualización cambia siempre: se compara sin ella.
    const comparable = JSON.stringify({ ...state, u: "" });
    if (!force && comparable === lastPanelJson) return;
    lastPanelJson = comparable;
    for (const panel of panels) await updateWidget(panel.chatId, panel.messageId, "panel", state);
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
