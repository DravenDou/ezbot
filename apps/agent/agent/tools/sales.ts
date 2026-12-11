import { defineDynamic, defineTool } from "eve/tools";
import { always } from "eve/tools/approval";
import { z } from "zod";
import { core } from "../lib/core.ts";
import { t } from "../lib/locale.ts";
import { plain, run } from "../lib/result.ts";

const record_sale = defineTool({
  description:
    "Record a sale with one or more lines. Get variantIds with search_products first. unitPrice is optional (defaults to the product price). If stock is not enough the whole sale is blocked: tell the user what is available.",
  inputSchema: z.object({
    lines: z
      .array(z.object({ variantId: z.string().uuid(), quantity: z.number().positive(), unitPrice: z.number().nonnegative().optional() }))
      .min(1),
    paymentMethod: z.string().optional().describe("One of the business payment methods."),
    note: z.string().optional(),
  }),
  async execute(input) {
    return run(async () => {
      const { sale, lowStock } = await core().sales.createSale(input);
      return { sale, lowStock };
    });
  },
});

const void_sale = defineTool({
  description: "Void a sale (stock returns and the income is voided). Use number, or last: true for the most recent one.",
  inputSchema: z.object({ number: z.number().int().positive().optional(), last: z.boolean().optional(), reason: z.string() }),
  approval: {
    request: always(),
    prompt: ({ input }) =>
      input.number !== undefined
        ? t(`¿Anulo la venta #${input.number}? (${input.reason})`, `Void sale #${input.number}? (${input.reason})`)
        : t(`¿Anulo la última venta? (${input.reason})`, `Void the last sale? (${input.reason})`),
  },
  async execute({ number, last, reason }) {
    return run(async () => ({ sale: await core().sales.voidSale(number !== undefined ? { number } : { last: last ?? true }, reason) }));
  },
});

const sales_report = defineTool({
  description: "Sales between two local dates (inclusive, YYYY-MM-DD). Without dates: today. Includes totals, average ticket, by payment method, by day and top products.",
  inputSchema: z.object({ from: z.string().optional(), to: z.string().optional() }),
  async execute(range) {
    return run(async () => ({ report: await core().sales.report(range) }));
  },
});

const list_recent_sales = defineTool({
  description: "List the most recent sales with their lines.",
  inputSchema: z.object({ limit: z.number().int().min(1).max(30).optional() }),
  async execute({ limit }) {
    return plain({ sales: await core().sales.listSales({ limit: limit ?? 10 }) });
  },
});

const tools = { record_sale, void_sale, sales_report, list_recent_sales };
export type SalesTools = typeof tools;

export default defineDynamic(async () => {
  const config = await core().setup.getBusiness();
  return config?.modules.includes("sales") ? tools : null;
});
