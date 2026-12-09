import { defineDynamic, defineTool, type DynamicToolResult } from "eve/tools";
import { z } from "zod";
import { core } from "../lib/core.ts";
import { plain, run } from "../lib/result.ts";
import { chartState } from "../lib/widgets/data.ts";
import { pinPanel, sendChart, sendQuickSale, type Sent } from "../lib/widgets/send.ts";

/** Chat de Telegram de la conversación actual (o el del dueño si la herramienta corre fuera de Telegram). */
async function chatOf(ctx: { channel?: { metadata?: Record<string, unknown> } }): Promise<string | null> {
  const fromChannel = ctx.channel?.metadata?.chatId;
  if (typeof fromChannel === "string" && fromChannel) return fromChannel;
  return (await core().setup.getBusiness())?.ownerChatId ?? null;
}

const CHART_KINDS = { sales_by_day: "d", top_products: "p", payment_methods: "m", busy_hours: "h" } as const;

/** Si Telegram no aceptó el widget, ya se mandó un mensaje de texto en su lugar: el modelo no debe hablar de tocar botones. */
const TEXT_NOTE = "Telegram did not accept widgets in this chat, so a text version was sent instead. Do not mention tapping it.";
const TEXT_CHART_NOTE =
  "Telegram did not accept widgets in this chat, so a text chart was already sent with the figures, the total and the change vs the previous period. Do not repeat them and do not mention tapping it: reply only with what the chart does not show, as one or two \"> 💡\" lines.";

function shownAs(sent: Sent | null, note = TEXT_NOTE) {
  if (!sent || sent.widget) return {};
  return { asText: true, note };
}

/** Si Telegram rechaza el widget, el modelo recibe el motivo (y puede contarlo) en vez de un fallo mudo. */
async function widgetCall<T>(send: () => Promise<T>): Promise<{ value: T } | { error: string }> {
  try {
    return { value: await send() };
  } catch (error) {
    console.error("[widgets] send failed", error);
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

const show_chart = defineTool({
  description:
    "Show an interactive chart inside the chat (a Telegram widget the user can tap: tabs for sales by day, top products, payment methods and busy hours; 7/30/90 day ranges). Use it whenever the user asks how sales are going, wants to see a chart, trends, best products or busiest hours. After it is shown, add at most one or two sentences with the key insight; do not repeat the numbers the chart already shows.",
  inputSchema: z.object({
    kind: z.enum(["sales_by_day", "top_products", "payment_methods", "busy_hours"]).default("sales_by_day"),
    days: z.union([z.literal(7), z.literal(30), z.literal(90)]).default(30),
  }),
  async execute({ kind, days }, ctx) {
    return run(async () => {
      const chatId = await chatOf(ctx);
      const k = CHART_KINDS[kind];
      const state = await chartState(k, days);
      const sent = await widgetCall(() => (chatId ? sendChart(chatId, k, days) : Promise.resolve(null)));
      if ("error" in sent) return { shown: false, error: sent.error, chart: plain(state) };
      // El modelo recibe los mismos números que ve el usuario para comentar el dato clave.
      return { shown: sent.value !== null, ...shownAs(sent.value, TEXT_CHART_NOTE), chart: plain(state) };
    });
  },
});

const open_quick_sale = defineTool({
  description:
    "Open the quick-sale register inside the chat: a Telegram widget with the best-selling products as buttons; the user taps products and a payment method and the sale is recorded instantly. Offer it when the user is going to make several sales in a row or asks for a register / POS / checkout.",
  inputSchema: z.object({}),
  async execute(_input, ctx) {
    return run(async () => {
      const chatId = await chatOf(ctx);
      const sent = await widgetCall(() => (chatId ? sendQuickSale(chatId) : Promise.resolve(null)));
      if ("error" in sent) return { shown: false, error: sent.error };
      if (sent.value === null) return { shown: false, reason: "no products with a price and stock above 0" };
      return { shown: true, ...shownAs(sent.value) };
    });
  },
});

const pin_live_panel = defineTool({
  description:
    "Send and pin the live 'Today' panel at the top of the chat: sales, profit and an hourly chart that update by themselves with every sale. Call it once right after the business is set up, or when the user asks for the panel again.",
  inputSchema: z.object({}),
  async execute(_input, ctx) {
    return run(async () => {
      const chatId = await chatOf(ctx);
      const sent = await widgetCall(() => (chatId ? pinPanel(chatId) : Promise.resolve(null)));
      if ("error" in sent) return { pinned: false, error: sent.error };
      return { pinned: sent.value !== null, ...shownAs(sent.value) };
    });
  },
});

const business_insights = defineTool({
  description:
    "Analysis of the business: products that will run out soon (days left at the current sales pace and how much to order), purchase costs that changed with a suggested price to keep the margin, products with no sales in 30 days, and estimated gross profit. Use it for 'what should I buy?', 'when will X run out?', 'what is not selling?', 'how much am I earning?'.",
  inputSchema: z.object({ days: z.number().int().min(7).max(90).default(30).describe("Window for profit, in days.") }),
  async execute({ days }) {
    return run(async () => {
      const c = core();
      const config = await c.setup.requireBusiness();
      const today = new Intl.DateTimeFormat("en-CA", { timeZone: config.timezone }).format(new Date());
      const from = new Date(Date.parse(`${today}T00:00:00Z`) - (days - 1) * 86_400_000).toISOString().slice(0, 10);
      const inventory = config.modules.includes("inventory");
      const [runningOut, costChanges, noSales, profit] = await Promise.all([
        inventory ? c.insights.stockForecast({ horizon: 10 }) : [],
        inventory ? c.insights.costChanges({ days: 30 }) : [],
        inventory ? c.insights.deadStock(30) : [],
        config.modules.includes("sales") ? c.insights.grossProfit({ from, to: today }) : null,
      ]);
      return plain({ runningOut: runningOut.slice(0, 15), costChanges: costChanges.slice(0, 10), noSales: noSales.slice(0, 15), profit, window: { from, to: today } });
    });
  },
});

export default defineDynamic(async (): Promise<DynamicToolResult> => {
  const config = await core().setup.getBusiness();
  if (!config) return null;
  if (!config.modules.includes("sales")) return { business_insights };
  return { business_insights, show_chart, open_quick_sale, pin_live_panel };
});
