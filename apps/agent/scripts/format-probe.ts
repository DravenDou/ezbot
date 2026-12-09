/**
 * Muestra en tu chat con el bot cómo se ven los formatos que usa el agente (tabla, lista de pedido, consejo y
 * bloque desplegable), con el mismo arreglo de Markdown que sus respuestas. Los mensajes quedan en el chat.
 *   node scripts/format-probe.ts [chat_id]
 * Usa TELEGRAM_BOT_TOKEN y, si no le pasas el chat, el primer id de ALLOWED_TELEGRAM_IDS que no sea el del bot.
 */
import { richMarkdown } from "../agent/lib/markdown.ts";

const token = process.env.TELEGRAM_BOT_TOKEN;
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

async function call(method: string, body: Record<string, unknown>) {
  const response = await fetch(`${base}/bot${token}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return (await response.json()) as { ok: boolean; description?: string };
}

const samples: [string, string][] = [
  [
    "sale",
    `✅ **Venta #51 registrada** · Bs 181,00
| Producto | Cant. | Importe |
|---|---|---|
| Cemento 50 kg | 2 bolsas | Bs 116,00 |
| Martillo de uña 16 oz | 1 unidad | Bs 65,00 |
| **Total** | | **Bs 181,00** |
💵 Efectivo
⚠️ **Cemento 50 kg**: quedan 8 bolsas (mínimo 10)`,
  ],
  [
    "order list",
    `### 🛒 Para pedir
- [ ] **Silicona transparente**: 10 unidades (queda 1, se acaba hoy)
- [ ] **Llave de paso 1/2**: 10 unidades (quedan 6, mínimo 10)
> 💡 Pide primero la silicona: es la que más rota.
> 💡 El jueves de 9 a 10 vendes más: ten stock listo para esa hora.`,
  ],
  [
    "folded list",
    `📦 **14 productos** en el inventario
- Cemento 50 kg: 45 bolsas
- Cable eléctrico 2.5 mm: 426 metros
- Tornillo autorroscante: 197 cajas
<details>
<summary>Ver los 11 restantes</summary>
- Alicate universal 8: 1 unidad
- Destornillador plano 1/4: 30 unidades
- Foco LED 12W: 30 unidades
</details>`,
  ],
];

for (const [name, markdown] of samples) {
  const result = await call("sendRichMessage", { chat_id: chatId, rich_message: { markdown: richMarkdown(markdown) } });
  console.log(`${result.ok ? "✔" : "✘"} ${name}${result.ok ? "" : `: ${result.description}`}`);
}
console.log("Open the chat with the bot to see how they look.");
