import { isDomainError } from "@eveproy/core";
import { callBot } from "../bot.ts";
import { core } from "../core.ts";
import { refreshLocale, t } from "../locale.ts";
import { richMarkdown } from "../live-chat.ts";
import { chartState, posState, type ChartKind } from "./data.ts";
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
export async function sendRich(chatId: string, markdown: string) {
  const sent = await callBot("sendRichMessage", { chat_id: chatId, rich_message: { markdown: richMarkdown(markdown) } });
  if (!sent.ok) await callBot("sendMessage", { chat_id: chatId, text: markdown.replace(/[*_`#|]/g, "") });
}

/** "1 unidad" / "18 unidades", "4 pares", "12 boxes". Las abreviaturas (kg, m, lt.) no cambian. */
function withUnit(quantity: number, unit: string, locale: string): string {
  if (quantity === 1 || unit.length <= 2 || /[^a-záéíóúñü ]/i.test(unit)) return `${quantity} ${unit}`;
  const plural =
    locale === "en"
      ? /(s|x|z|ch|sh)$/i.test(unit)
        ? `${unit}es`
        : /[^aeiou]y$/i.test(unit)
          ? `${unit.slice(0, -1)}ies`
          : `${unit}s`
      : /[aeiouáéó]$/i.test(unit)
        ? `${unit}s`
        : /z$/i.test(unit)
          ? `${unit.slice(0, -1)}ces`
          : /s$/i.test(unit)
            ? unit
            : // galón → galones: la tilde de la última sílaba se pierde al sumar una.
              `${unit.replace(/[áéíóú](?=[nl]$)/i, (v) => v.normalize("NFD").slice(0, 1))}es`;
  return `${quantity} ${plural}`;
}

/** Qué reponer y cuánto pedir para cubrir ~14 días de ventas (o el doble del mínimo si no se vende). */
export async function restockMarkdown(): Promise<string> {
  const c = core();
  const config = await c.setup.requireBusiness();
  const forecast = await c.insights.stockForecast({ horizon: 10 });
  if (forecast.length === 0) return t("✅ No hay nada urgente por reponer.", "✅ Nothing urgent to restock.");
  const rows = forecast.slice(0, 15).map((f) => {
    const target = Math.max(f.soldPerDay * 14, (f.minStock ?? 0) * 2, 1);
    const order = Math.max(Math.ceil(target - f.stock), 1);
    const when =
      f.stock <= 0
        ? t("agotado", "out of stock")
        : f.daysLeft === null
          ? t("bajo el mínimo", "below minimum")
          : f.daysLeft < 1
            ? t("hoy", "today")
            : Math.round(f.daysLeft) === 1
              ? t("1 día", "1 day")
              : `${Math.round(f.daysLeft)} ${t("días", "days")}`;
    return `| ${f.name} | ${f.stock} | ${when} | **${withUnit(order, f.unit, config.locale)}** |`;
  });
  return [
    `### ${t("🧾 Lista de pedido", "🧾 Restock list")}`,
    "",
    `| ${t("Producto", "Product")} | ${t("Stock", "Stock")} | ${t("Se acaba", "Runs out")} | ${t("Pedir", "Order")} |`,
    "|:--|--:|:--|--:|",
    ...rows,
    "",
    t(
      "_Cantidades para cubrir unas 2 semanas al ritmo de venta actual._",
      "_Quantities to cover about 2 weeks at the current sales pace._",
    ),
  ].join("\n");
}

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
        if (arg === "lo") return sendRich(chatId, await restockMarkdown());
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
        if (arg === "po") return sendRich(chatId, await restockMarkdown());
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

