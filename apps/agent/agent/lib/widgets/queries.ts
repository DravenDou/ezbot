import { isDomainError } from "@eveproy/core";
import { callBot } from "../bot.ts";
import { core } from "../core.ts";
import { refreshLocale, t } from "../locale.ts";
import { sendSupplierOrders } from "../orders.ts";
import { chartState, posState, type ChartKind } from "./data.ts";
import { sendRich } from "./fallback.ts";
import { pinPanel, refreshPanel, sendChart, sendQuickSale, updateWidget } from "./send.ts";

/** Update `widget_query` de Telegram: un toque (o un pedido en segundo plano) dentro de un widget. */
export type WidgetQuery = {
  id: string;
  from: { id: number; first_name?: string };
  chat?: { id: number };
  message_id?: number;
  data: string;
};

async function answer(query: WidgetQuery, data = "") {
  await callBot("answerWidgetQuery", { widget_query_id: query.id, data });
}

/** Mensaje enriquecido con texto plano de respaldo. */
export { sendRich };

/** Venta desde la caja rápida: "s:<medio>:<i>x<cantidad>,…" con índices de la lista del widget. */
async function quickSale(query: WidgetQuery, chatId: string, messageId: string, payload: string) {
  const [methodIndex, items] = [payload.slice(0, payload.indexOf(":")), payload.slice(payload.indexOf(":") + 1)];
  const widget = await core().setup.getWidget(chatId, messageId);
  const store = widget?.data as { variantIds?: string[]; methods?: string[] } | undefined;
  if (!store?.variantIds) return answer(query, JSON.stringify({ e: t("Esta caja ya no está activa: pide una nueva.", "This register is no longer active: ask for a new one.") }));
  const lines = items
    .split(",")
    .map((pair) => pair.split("x").map(Number) as [number, number])
    .filter(([i, q]) => Number.isInteger(i) && store.variantIds![i] && q > 0)
    .map(([i, q]) => ({ variantId: store.variantIds![i]!, quantity: q }));
  if (lines.length === 0) return answer(query, JSON.stringify({ e: t("No hay productos en la venta.", "The sale is empty.") }));
  const paymentMethod = store.methods?.[Number(methodIndex)];
  try {
    const { sale, lowStock } = await core().sales.createSale({ lines, paymentMethod, note: t("Caja rápida", "Quick sale") });
    const warning = lowStock.map((l) => `${l.productName}: ${t("quedan", "left")} ${l.stock}`).join(" · ");
    await answer(query, JSON.stringify({ n: sale.number, t: sale.total, ...(warning ? { w: warning.slice(0, 200) } : {}) }));
  } catch (error) {
    if (isDomainError(error) && error.code === "INSUFFICIENT_STOCK") {
      const details = (error.details as { shortages?: { productName: string; available: number }[] } | undefined)?.shortages ?? [];
      const text = details.map((d) => `${d.productName}: ${t("solo hay", "only")} ${d.available}`).join(" · ");
      await answer(query, JSON.stringify({ e: text || t("No alcanza el stock.", "Not enough stock.") }));
    } else {
      console.error("[widgets] quick sale failed", error);
      await answer(query, JSON.stringify({ e: t("No se pudo registrar la venta.", "Could not record the sale.") }));
    }
    return;
  }
  // Stock nuevo en la misma caja (mismo orden de productos).
  const fresh = await posState(store.variantIds);
  await updateWidget(chatId, messageId, "pos", fresh.state, { variantIds: fresh.variantIds, methods: fresh.methods });
}

/**
 * Atiende un pedido de widget. Solo el dueño (ALLOWED_TELEGRAM_IDS) puede usarlos.
 * Prefijos: pn: panel · ch: gráficos · s: caja rápida · bf: briefing.
 */
export async function handleWidgetQuery(query: WidgetQuery, allowed: Set<string>) {
  if (!allowed.has(String(query.from.id)) || !query.chat || query.message_id === undefined) {
    return answer(query, JSON.stringify({ e: "Not allowed" }));
  }
  await refreshLocale();
  const chatId = String(query.chat.id);
  const messageId = String(query.message_id);
  const [ns, ...rest] = query.data.split(":");
  const arg = rest.join(":");
  try {
    switch (ns) {
      case "pn":
        if (arg === "r") {
          await answer(query);
          return refreshPanel(true);
        }
        await answer(query);
        if (arg === "ch") return void (await sendChart(chatId, "d", 7));
        if (arg === "pos") return void (await sendQuickSale(chatId));
        if (arg === "lo") return void (await sendSupplierOrders(chatId));
        if (arg === "pin") return void (await pinPanel(chatId));
        return;
      case "ch": {
        const [kind, range] = arg.split(":");
        const state = await chartState((["d", "p", "m", "h"].includes(kind!) ? kind : "d") as ChartKind, Number(range) || 30);
        await answer(query, JSON.stringify(state));
        // Se guarda la pestaña elegida (al reabrir el chat se ve igual), solo si el mensaje es un gráfico.
        if ((await core().setup.getWidget(chatId, messageId))?.kind === "chart") await updateWidget(chatId, messageId, "chart", state);
        return;
      }
      case "s":
        return quickSale(query, chatId, messageId, arg);
      case "bf":
        await answer(query);
        if (arg === "po") return void (await sendSupplierOrders(chatId));
        if (arg === "ch") return void (await sendChart(chatId, "d", 30));
        return;
      default:
        return answer(query);
    }
  } catch (error) {
    console.error("[widgets] query failed", query.data, error);
    return answer(query, JSON.stringify({ e: t("Algo falló. Prueba de nuevo.", "Something failed. Try again.") }));
  }
}

