import { callBot } from "./bot.ts";
import { COMMAND_MENU } from "./command-menu.ts";
import { core } from "./core.ts";
import { type Locale, refreshLocale, t } from "./locale.ts";
import { pinPanel, sendChart, sendQuickSale } from "./widgets/send.ts";
import { sendSupplierOrders } from "./orders.ts";
import { sendRich } from "./widgets/queries.ts";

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
  syncCommandMenu(config.locale);
  if (!config.modules.includes("sales") && command !== "pedido") {
    await sendRich(chatId, t("Esa función necesita el módulo de ventas.", "That needs the sales module."));
    return true;
  }
  try {
    if (command === "panel") await pinPanel(chatId);
    if (command === "graficos") await sendChart(chatId, "d", 30);
    if (command === "pedido") await sendSupplierOrders(chatId);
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

let menuLocale: Locale | null = null;

/**
 * Antes de configurar el negocio, el menú sale en el idioma de la app de Telegram de cada uno.
 * Después sigue el idioma del negocio (el que se eligió al configurarlo), para todos. Se llama con el
 * idioma ya leído (sin otra consulta): solo habla con Telegram en el primer uso de cada arranque y
 * cuando el idioma cambia.
 */
export function syncCommandMenu(locale: Locale): void {
  if (locale === menuLocale) return;
  menuLocale = locale;
  void (async () => {
    const set = await callBot("setMyCommands", { commands: COMMAND_MENU[locale] });
    // El menú por idioma de la app ganaría al general: se borra para que todos vean el del negocio.
    const cleared = await callBot("deleteMyCommands", { language_code: "es" });
    if (!set.ok || !cleared.ok) menuLocale = null;
  })().catch(() => {
    menuLocale = null;
  });
}
