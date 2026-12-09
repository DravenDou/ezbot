/** Textos del menú "/" de Telegram. Sin dependencias: también lo usa scripts/register-webhook.ts al arrancar. */
// Los nombres de los comandos son los mismos en los dos idiomas.
export const COMMAND_MENU: Record<"es" | "en", { command: string; description: string }[]> = {
  es: [
    { command: "panel", description: "📌 Fijar el panel de hoy" },
    { command: "caja", description: "🧾 Caja: lo más vendido y sus precios" },
    { command: "graficos", description: "📈 Gráficos de ventas" },
    { command: "pedido", description: "🛒 Pedidos por proveedor, listos para enviar" },
  ],
  en: [
    { command: "panel", description: "📌 Pin today's panel" },
    { command: "caja", description: "🧾 Register: best sellers and prices" },
    { command: "graficos", description: "📈 Sales charts" },
    { command: "pedido", description: "🛒 Orders by supplier, ready to send" },
  ],
};
