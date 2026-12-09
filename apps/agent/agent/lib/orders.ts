import { formatMoney, type SupplierOrder } from "@eveproy/core";
import { callBot } from "./bot.ts";
import { core } from "./core.ts";
import { t } from "./locale.ts";
import { plainText, richMarkdown } from "./markdown.ts";
import { withUnit } from "./units.ts";

/** Un pedido largo no cabe en el enlace de un botón: el texto para el proveedor lleva hasta estas líneas. */
const SHARE_LINES = 25;

function when(line: SupplierOrder["lines"][number]): string {
  if (line.stock <= 0) return t("agotado", "out of stock");
  if (line.daysLeft === null) return t("bajo el mínimo", "below minimum");
  if (line.daysLeft < 1) return t("se acaba hoy", "runs out today");
  const days = Math.round(line.daysLeft);
  return days === 1 ? t("se acaba en 1 día", "runs out in 1 day") : t(`se acaba en ${days} días`, `runs out in ${days} days`);
}

/** Mensaje para el dueño (tabla con lo que hay que pedir) y texto listo para mandarle al proveedor. */
export async function supplierOrderMessages(): Promise<{ orders: SupplierOrder[]; coverDays: number; messages: { supplier: string | null; markdown: string; share: string }[] }> {
  const c = core();
  const config = await c.setup.requireBusiness();
  const fmt = (value: number) => formatMoney(config, value);
  const plan = await c.insights.restockPlan();
  const messages = plan.orders.map((order) => {
    const count = order.lines.length;
    const products = count === 1 ? t("1 producto", "1 product") : t(`${count} productos`, `${count} products`);
    const title = order.supplier
      ? `🛒 **${t("Pedido para", "Order for")} ${order.supplier}** · ${products}`
      : `🛒 **${t("Sin proveedor asignado", "No supplier yet")}** · ${products}`;
    const rows = order.lines.map((l) => `| ${l.name} | **${withUnit(l.order, l.unit, config.locale)}** | ${withUnit(l.stock, l.unit, config.locale)} |`);
    const total =
      order.estimatedTotal !== null ? [`| **${t("Costo estimado", "Estimated cost")}** | | **${fmt(order.estimatedTotal)}** |`] : [];
    const urgent = order.lines.filter((l) => l.stock <= 0 || (l.daysLeft !== null && l.daysLeft < 3));
    const markdown = [
      title,
      "",
      `| ${t("Producto", "Product")} | ${t("Pedir", "Order")} | ${t("Hay", "In stock")} |`,
      "|:--|--:|--:|",
      ...rows,
      ...total,
      "",
      ...(urgent.length > 0 ? [`⚠️ ${urgent.map((l) => `**${l.name}**: ${when(l)}`).join(" · ")}`, ""] : []),
      order.supplier
        ? t("👉 Toca un botón para mandarle el pedido, o reenvía este mensaje.", "👉 Tap a button to send the order, or forward this message.")
        : t(
            "> 💡 Cuando registres una compra con el proveedor, sus productos se agrupan solos aquí.",
            "> 💡 Once you record a purchase with the supplier, its products are grouped here on their own.",
          ),
    ].join("\n");
    const lines = order.lines.slice(0, SHARE_LINES).map((l) => `• ${withUnit(l.order, l.unit, config.locale)} ${t("de", "of")} ${l.name}`);
    const more = order.lines.length > SHARE_LINES ? [t(`… y ${order.lines.length - SHARE_LINES} más`, `… and ${order.lines.length - SHARE_LINES} more`)] : [];
    const share = [
      order.supplier ? t(`Hola ${order.supplier}, quisiera hacer este pedido:`, `Hi ${order.supplier}, I'd like to place this order:`) : t("Hola, quisiera hacer este pedido:", "Hi, I'd like to place this order:"),
      ...lines,
      ...more,
      t("Gracias.", "Thank you."),
      ...(config.name ? [config.name] : []),
    ].join("\n");
    return { supplier: order.supplier, markdown, share };
  });
  return { orders: plan.orders, coverDays: plan.coverDays, messages };
}

/** Botones para mandar el pedido: WhatsApp (lo más usado con proveedores) y Telegram. */
function shareButtons(text: string) {
  const encoded = encodeURIComponent(text);
  return {
    inline_keyboard: [
      [
        { text: t("📲 WhatsApp", "📲 WhatsApp"), url: `https://wa.me/?text=${encoded}` },
        { text: t("✈️ Telegram", "✈️ Telegram"), url: `https://t.me/share/url?url=${encoded}` },
      ],
    ],
  };
}

/** Manda un mensaje por proveedor (así cada uno se reenvía solo). Devuelve cuántos se mandaron. */
export async function sendSupplierOrders(chatId: string) {
  const result = await supplierOrderMessages();
  if (result.messages.length === 0) {
    await sendText(chatId, t("✅ No hay nada urgente por reponer.", "✅ Nothing urgent to restock."));
    return { ...result, sent: 0 };
  }
  let sent = 0;
  for (const message of result.messages) {
    if (await sendText(chatId, message.markdown, shareButtons(message.share))) sent++;
  }
  return { ...result, sent };
}

/** Mensaje enriquecido con botones; si Telegram no lo acepta, texto plano con los mismos botones. */
async function sendText(chatId: string, markdown: string, replyMarkup?: Record<string, unknown>): Promise<boolean> {
  const markup = replyMarkup ? { reply_markup: replyMarkup } : {};
  const rich = await callBot("sendRichMessage", { chat_id: chatId, rich_message: { markdown: richMarkdown(markdown) }, ...markup });
  if (rich.ok) return true;
  const plain = await callBot("sendMessage", { chat_id: chatId, text: plainText(markdown), ...markup });
  return plain.ok;
}
