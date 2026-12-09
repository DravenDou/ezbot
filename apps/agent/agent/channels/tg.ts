import { timingSafeEqual } from "node:crypto";
import { defineChannel, POST } from "eve/channels";
import { allowedTelegramIds } from "../lib/access.ts";
import { handleWidgetQuery, type WidgetQuery } from "../lib/widgets/queries.ts";

/**
 * Puerta de entrada del webhook de Telegram. eve solo entiende mensajes y botones; los pedidos de los
 * widgets (`widget_query`) se atienden aquí y todo lo demás se reenvía tal cual al canal de Telegram de eve.
 */
const EVE_TELEGRAM_ROUTE = "/eve/v1/telegram";
const SECRET_HEADER = "x-telegram-bot-api-secret-token";

function validSecret(received: string | null): boolean {
  const expected = process.env.TELEGRAM_WEBHOOK_SECRET_TOKEN;
  if (!expected || !received) return false;
  const a = Buffer.from(received);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export default defineChannel({
  routes: [
    POST("/eve/v1/tg/updates", async (request, { waitUntil }) => {
      if (!validSecret(request.headers.get(SECRET_HEADER))) return new Response("unauthorized", { status: 401 });
      const raw = await request.text();
      let update: { widget_query?: WidgetQuery; stopped_message_generation?: unknown } = {};
      try {
        update = JSON.parse(raw);
      } catch {
        return new Response("ok");
      }
      if (update.widget_query) {
        waitUntil(handleWidgetQuery(update.widget_query, allowedTelegramIds).catch((error) => console.error("[tg] widget query", error)));
        return new Response("ok");
      }
      if (update.stopped_message_generation) return new Response("ok");

      // Mensajes y botones: al canal de Telegram de eve, en este mismo proceso.
      const port = process.env.PORT ?? (new URL(request.url).port || "3000");
      const forwarded = await fetch(`http://127.0.0.1:${port}${EVE_TELEGRAM_ROUTE}`, {
        method: "POST",
        headers: { "content-type": "application/json", [SECRET_HEADER]: request.headers.get(SECRET_HEADER)! },
        body: raw,
      });
      return new Response(await forwarded.text(), { status: forwarded.status });
    }),
  ],
});
