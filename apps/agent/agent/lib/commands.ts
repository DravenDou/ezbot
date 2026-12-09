import { core } from "./core.ts";
import { refreshLocale, t } from "./locale.ts";
import { pinPanel, sendChart, sendQuickSale } from "./widgets/send.ts";
import { restockMarkdown, sendRich } from "./widgets/queries.ts";

/**
 * Comandos del menú del bot. Se atienden directo (sin pasar por el modelo): son instantáneos.
 * Devuelve true si el mensaje era un comando conocido y ya se respondió.
 */
export async function runCommand(text: string | undefined, chatId: string): Promise<boolean> {
  const command = /^\/([a-z]+)(?:@\w+)?\s*$/i.exec(text?.trim() ?? "")?.[1]?.toLowerCase();
  if (!command || !["panel", "caja", "graficos", "pedido"].includes(command)) return false;
  const config = await core().setup.getBusiness();
  if (!config) return false; // Sin negocio configurado, el agente guía el onboarding.
  await refreshLocale();
  if (!config.modules.includes("sales") && command !== "pedido") {
    await sendRich(chatId, t("Esa función necesita el módulo de ventas.", "That needs the sales module."));
    return true;
  }
  try {
    if (command === "panel") await pinPanel(chatId);
    if (command === "graficos") await sendChart(chatId, "d", 30);
    if (command === "pedido") await sendRich(chatId, await restockMarkdown());
    if (command === "caja" && (await sendQuickSale(chatId)) === null) {
      await sendRich(chatId, t("Todavía no hay productos con precio y stock mayor a 0 para la caja.", "There are no products with a price and stock above 0 for the register yet."));
    }
  } catch (error) {
    console.error(`[commands] /${command} failed`, error);
    const reason = error instanceof Error ? error.message : String(error);
    await sendRich(chatId, t(`No pude mostrar eso: ${reason}`, `I couldn't show that: ${reason}`));
  }
  return true;
}
