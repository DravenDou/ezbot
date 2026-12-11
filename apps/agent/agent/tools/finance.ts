import { defineDynamic, defineTool } from "eve/tools";
import { always } from "eve/tools/approval";
import { z } from "zod";
import { core } from "../lib/core.ts";
import { money, t } from "../lib/locale.ts";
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
  description: "Void an income/expense recorded by hand or by a fixed expense (e.g. a rent that was not paid this month). Use number, or last: true.",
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

const add_recurring_expense = defineTool({
  description:
    "Set up a fixed expense (or income) that repeats: rent, salaries, internet, a loan. It is recorded automatically on its date every month (or every week) and the user is told when it is recorded; the morning summary warns a few days before. By default the first time is the next time that day comes, after today.",
  inputSchema: z.object({
    description: z.string().describe("Short name, e.g. 'Alquiler del local', 'Sueldo de Ana'."),
    amount: z.number().positive(),
    category: z.string().describe("Finance category name or key (e.g. Alquiler, Sueldos, Servicios básicos)."),
    kind: z.enum(["expense", "income"]).default("expense"),
    frequency: z.enum(["monthly", "weekly"]).default("monthly"),
    dayOfMonth: z.number().int().min(1).max(31).optional().describe("For monthly: the day it is paid (31 = last day in short months)."),
    startOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("First date (today or later). Use it for weekly ones or to start on a given date."),
    paymentMethod: z.string().optional(),
  }),
  approval: {
    request: always(),
    prompt: ({ input }) => {
      const every =
        input.frequency === "weekly"
          ? t("cada semana", "every week")
          : input.dayOfMonth
            ? t(`el día ${input.dayOfMonth} de cada mes`, `on day ${input.dayOfMonth} of every month`)
            : t("cada mes", "every month");
      return t(
        `¿Registro ${input.description} (${money(input.amount)}) automáticamente ${every}?`,
        `Record ${input.description} (${money(input.amount)}) automatically ${every}?`,
      );
    },
  },
  async execute(input) {
    return run(async () => ({ recurring: await core().finance.addRecurring(input) }));
  },
});

const list_recurring_expenses = defineTool({
  description: "List the fixed expenses and income that repeat (rent, salaries...), with their amount and next date.",
  inputSchema: z.object({}),
  async execute() {
    return plain({ recurring: await core().finance.listRecurring() });
  },
});

const cancel_recurring_expense = defineTool({
  description: "Stop a fixed expense or income from repeating. Past records stay. Use its number (#) or its name.",
  inputSchema: z.object({ number: z.number().int().positive().optional(), description: z.string().optional() }),
  approval: {
    request: always(),
    prompt: ({ input }) =>
      input.number !== undefined
        ? t(`¿Dejo de registrar el gasto fijo #${input.number}?`, `Stop recording fixed expense #${input.number}?`)
        : t(`¿Dejo de registrar "${input.description}" automáticamente?`, `Stop recording "${input.description}" automatically?`),
  },
  async execute(input) {
    return run(async () => ({ cancelled: await core().finance.cancelRecurring(input) }));
  },
});

const tools = {
  record_transaction,
  void_transaction,
  finance_summary,
  list_transactions,
  add_recurring_expense,
  list_recurring_expenses,
  cancel_recurring_expense,
};
export type FinanceTools = typeof tools;

export default defineDynamic(async () => {
  const config = await core().setup.getBusiness();
  return config?.modules.includes("finance") ? tools : null;
});
