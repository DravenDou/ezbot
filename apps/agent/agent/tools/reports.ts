import { formatMoney } from "@eveproy/core";
import { defineDynamic, defineTool, type DynamicToolResult } from "eve/tools";
import { z } from "zod";
import { sendDocument } from "../lib/bot.ts";
import { chatOf } from "../lib/chat.ts";
import { core } from "../lib/core.ts";
import { t } from "../lib/locale.ts";
import { sendSupplierOrders } from "../lib/orders.ts";
import { plain, run } from "../lib/result.ts";

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

const export_excel = defineTool({
  description:
    "Send an Excel file (.xlsx) to the chat with the business data: inventory (current stock, costs, prices and values), sales (one row per sold line), finance (income and expenses), purchases, or all of them (one sheet each). Use it when the user asks for Excel, a spreadsheet, a file for the accountant, or to download or export data. Without dates: the current month.",
  inputSchema: z.object({
    report: z.enum(["inventory", "sales", "finance", "purchases", "all"]),
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Local date, inclusive. Ignored for inventory."),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  }),
  async execute({ report, from, to }, ctx) {
    return run(async () => {
      const chatId = await chatOf(ctx);
      if (!chatId) return { sent: false, error: "No chat to send the file to." };
      const out = await core().insights.exportXlsx(report, { from, to });
      const rows = out.sheets.reduce((a, s) => a + s.rows, 0);
      const config = await core().setup.requireBusiness();
      const day = (date: string) =>
        new Intl.DateTimeFormat(config.locale === "en" ? "en-US" : "es", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })
          .format(new Date(`${date}T12:00:00Z`))
          .replace(/\./g, "");
      const period = report === "inventory" ? t("al día de hoy", "as of today") : out.from === out.to ? day(out.from) : `${day(out.from)} → ${day(out.to)}`;
      const caption = `📊 ${out.sheets.map((s) => s.name).join(" · ")} · ${period}`;
      const sent = await sendDocument(chatId, out.file, out.filename, { caption, contentType: XLSX });
      if (!sent.ok) return { sent: false, error: sent.description };
      return {
        sent: true,
        file: out.filename,
        sheets: out.sheets,
        rows,
        note: "The file is already in the chat with a caption. Reply with one short line (what it has), no table, no figures.",
      };
    });
  },
});

const prepare_supplier_orders = defineTool({
  description:
    "Prepare the purchase orders for suppliers: what is running out or below the minimum, how much to order to cover about 2 weeks, grouped by supplier (from past purchases), with the estimated cost. Sends one message per supplier to the chat with buttons to send it by WhatsApp or Telegram. Use it for 'what should I order?', 'prepare the order', 'send the order to my supplier'.",
  inputSchema: z.object({}),
  async execute(_input, ctx) {
    return run(async () => {
      const chatId = await chatOf(ctx);
      if (!chatId) return { sent: 0, error: "No chat to send the orders to." };
      const config = await core().setup.requireBusiness();
      const result = await sendSupplierOrders(chatId);
      return {
        sent: result.sent,
        coverDays: result.coverDays,
        orders: plain(
          result.orders.map((o) => ({
            supplier: o.supplier,
            products: o.lines.length,
            estimatedTotal: o.estimatedTotal === null ? null : formatMoney(config, o.estimatedTotal),
          })),
        ),
        note:
          result.sent > 0
            ? "One message per supplier is already in the chat with the table and the send buttons. Do not repeat the products. Reply with at most one short line, or one \"> 💡\" tip if something is urgent."
            : "Nothing needs restocking: say so in one line.",
      };
    });
  },
});

const tools = { export_excel, prepare_supplier_orders };
export type ReportTools = typeof tools;

export default defineDynamic(async (): Promise<DynamicToolResult> => {
  const config = await core().setup.getBusiness();
  if (!config) return null;
  return config.modules.includes("inventory") ? tools : { export_excel };
});
