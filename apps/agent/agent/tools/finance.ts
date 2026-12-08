import { defineDynamic, defineTool } from "eve/tools";
import { always } from "eve/tools/approval";
import { z } from "zod";
import { core } from "../lib/core.ts";
import { t } from "../lib/locale.ts";
import { plain, run } from "../lib/result.ts";

const record_transaction = defineTool({
  description:
    "Record income or an expense manually (rent, salary, groceries...). Sales and purchase invoices are recorded automatically: do not record them again here.",
  inputSchema: z.object({
    kind: z.enum(["income", "expense"]),
    category: z.string().describe("Finance category name or key."),
    amount: z.number().positive(),
    occurredOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Local date; default today."),
    description: z.string().optional(),
    paymentMethod: z.string().optional(),
    attributes: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
  }),
  async execute(input) {
    return run(async () => ({ transaction: await core().finance.recordTransaction(input) }));
  },
});

const void_transaction = defineTool({
  description: "Void a manual income/expense recorded by mistake. Use number, or last: true.",
  inputSchema: z.object({ number: z.number().int().positive().optional(), last: z.boolean().optional(), reason: z.string() }),
  approval: {
    request: always(),
    prompt: ({ input }) =>
      input.number !== undefined
        ? t(`¿Anulo el movimiento #${input.number}? (${input.reason})`, `Void movement #${input.number}? (${input.reason})`)
        : t(`¿Anulo el último movimiento? (${input.reason})`, `Void the last movement? (${input.reason})`),
  },
  async execute({ number, last, reason }) {
    return run(async () => ({
      transaction: await core().finance.voidTransaction(number !== undefined ? { number } : { last: last ?? true }, reason),
    }));
  },
});

const finance_summary = defineTool({
  description: "Income, expenses and balance between two local dates (YYYY-MM-DD, inclusive), by category and by day. Without dates: the current month.",
  inputSchema: z.object({ from: z.string().optional(), to: z.string().optional() }),
  async execute(range) {
    return run(async () => ({ summary: await core().finance.summary(range) }));
  },
});

const list_transactions = defineTool({
  description: "List income/expense movements, optionally filtered by dates and kind.",
  inputSchema: z.object({
    from: z.string().optional(),
    to: z.string().optional(),
    kind: z.enum(["income", "expense"]).optional(),
    limit: z.number().int().min(1).max(100).optional(),
  }),
  async execute(filter) {
    return plain({ transactions: await core().finance.listTransactions(filter) });
  },
});

const tools = { record_transaction, void_transaction, finance_summary, list_transactions };

export default defineDynamic(async () => {
  const config = await core().setup.getBusiness();
  return config?.modules.includes("finance") ? tools : null;
});
