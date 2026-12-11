import { defineDynamic, defineTool } from "eve/tools";
import { always } from "eve/tools/approval";
import { z } from "zod";
import { core } from "../lib/core.ts";
import { dateLabel, money, t } from "../lib/locale.ts";
import { run } from "../lib/result.ts";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const record_owner_draw = defineTool({
  description:
    "Money the owner takes out of the business for themselves ('saqué 300 para mí', 'me pagué 2000'). It is NOT an expense: " +
    "profit stays the same, the cash goes down. If it goes to a savings goal, pass the goal.",
  inputSchema: z.object({
    amount: z.number().positive(),
    description: z.string().optional(),
    paymentMethod: z.string().optional(),
    occurredOn: date.optional().describe("Local date; default today."),
    goal: z.union([z.string(), z.number().int().positive()]).optional().describe("Savings goal name or number."),
  }),
  async execute(input) {
    return run(async () => await core().finance.recordOwnerDraw(input));
  },
});

const void_owner_draw = defineTool({
  description: "Undo an owner withdrawal recorded by mistake. Use its number, or last: true.",
  inputSchema: z.object({ number: z.number().int().positive().optional(), last: z.boolean().optional(), reason: z.string() }),
  approval: {
    request: always(),
    prompt: ({ input }) =>
      input.number !== undefined
        ? t(`¿Anulo el retiro #${input.number}? (${input.reason})`, `Void withdrawal #${input.number}? (${input.reason})`)
        : t(`¿Anulo el último retiro? (${input.reason})`, `Void the last withdrawal? (${input.reason})`),
  },
  async execute({ number, last, reason }) {
    return run(async () => ({ draw: await core().finance.voidOwnerDraw(number !== undefined ? { number } : { last: last ?? true }, reason) }));
  },
});

const owner_money = defineTool({
  description:
    "The owner's money this month: business profit so far, how much they took out, how much they can still take without leaving " +
    "the fixed expenses uncovered (safeToWithdraw), last month, and their savings goals. Use for '¿cuánto puedo sacar?', '¿cuánto me pagué?', '¿cómo van mis ahorros?'.",
  inputSchema: z.object({}),
  async execute() {
    return run(async () => await core().finance.ownerMoney());
  },
});

const create_savings_goal = defineTool({
  description: "Start a savings goal ('quiero juntar 5000 para una moto en marzo').",
  inputSchema: z.object({
    name: z.string().min(1),
    target: z.number().positive(),
    deadline: date.optional().describe("Local date to reach it."),
  }),
  approval: {
    request: always(),
    prompt: ({ input }) =>
      t(
        `¿Creo la meta "${input.name}" de ${money(input.target)}${input.deadline ? ` para el ${dateLabel(input.deadline)}` : ""}?`,
        `Create the goal "${input.name}" for ${money(input.target)}${input.deadline ? ` by ${dateLabel(input.deadline)}` : ""}?`,
      ),
  },
  async execute(input) {
    return run(async () => ({ goal: await core().finance.createSavingsGoal(input) }));
  },
});

const move_savings = defineTool({
  description:
    "Add money to a savings goal that does not come out of the business (positive), or take money out of it (negative). " +
    "If it comes from the business cash, use record_owner_draw with the goal instead.",
  inputSchema: z.object({
    goal: z.union([z.string(), z.number().int().positive()]),
    amount: z.number().refine((n) => n !== 0, "Amount cannot be 0"),
    note: z.string().optional(),
  }),
  async execute(input) {
    return run(async () => ({ goal: await core().finance.moveSavings(input) }));
  },
});

const update_savings_goal = defineTool({
  description: "Rename a savings goal, change its target or deadline, or cancel it.",
  inputSchema: z.object({
    goal: z.union([z.string(), z.number().int().positive()]),
    name: z.string().optional(),
    target: z.number().positive().optional(),
    deadline: date.nullable().optional(),
    cancel: z.boolean().optional(),
  }),
  approval: {
    request: async (ctx) => ((ctx.toolInput as { cancel?: boolean } | undefined)?.cancel ? "user-approval" : "not-applicable"),
    prompt: ({ input }) => t(`¿Cancelo la meta "${input.goal}"?`, `Cancel the goal "${input.goal}"?`),
  },
  async execute({ goal, ...changes }) {
    return run(async () => ({ goal: await core().finance.updateSavingsGoal(goal, changes) }));
  },
});

const tools = { record_owner_draw, void_owner_draw, owner_money, create_savings_goal, move_savings, update_savings_goal };
export type OwnerTools = typeof tools;

export default defineDynamic(async () => {
  const config = await core().setup.getBusiness();
  return config?.modules.includes("finance") ? tools : null;
});
