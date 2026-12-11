import { HISTORY_SOURCES } from "@eveproy/core";
import { defineDynamic, defineTool } from "eve/tools";
import { always } from "eve/tools/approval";
import { z } from "zod";
import { chatOf } from "../lib/chat.ts";
import { core } from "../lib/core.ts";
import { t } from "../lib/locale.ts";
import { run } from "../lib/result.ts";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const search_history = defineTool({
  description:
    "Search by keywords everything said in this chat and everything recorded: sales, purchases, manual expenses and income, to-dos, documents and owner draws. " +
    "Use it when the answer is not in the conversation you can see: 'what did I tell you about Ferrosur's cement?', 'when did I pay the municipal license?', " +
    "'how much did Ferrosur charge me last time?'. Postgres does the search and returns only the best few matches, cut short, with the bot's answer next to each owner message. " +
    "For totals and reports use the report tools instead.",
  inputSchema: z.object({
    query: z.string().min(1).describe("2 to 5 keywords, no filler words: 'cemento ferrosur', 'patente municipal'. Not the whole question."),
    from: date.optional().describe("Local date YYYY-MM-DD, computed from the <clock>, when the user named a period ('en octubre', 'la semana pasada')."),
    to: date.optional(),
    sources: z
      .array(z.enum(HISTORY_SOURCES))
      .optional()
      .describe("Only these: chat (messages), sale, purchase, expense, income, note, document, draw. Omit to search everything."),
  }),
  async execute(input, ctx) {
    return run(async () => {
      const chatId = await chatOf(ctx);
      // El mensaje que se está respondiendo ya lo ve el modelo: no se devuelve como "historial".
      const result = await core().history.search({ ...input, limit: 8, ...(chatId ? { exclude: { chatId } } : {}) });
      if (result.hits.length === 0) return { ...result, hint: "Nothing found. Try other words, singular forms or a wider period before saying it is not there." };
      return result.fuzzy ? { ...result, hint: "No exact match: these are close spellings. Check they are what the user meant." } : result;
    });
  },
});

const forget_history = defineTool({
  description:
    "Delete from the searchable chat history the messages that contain ALL these keywords ('olvida lo que te dije de la clave del banco'). " +
    "It does not touch sales, expenses or other records.",
  inputSchema: z.object({ query: z.string().min(1).describe("The keywords of the messages to delete.") }),
  approval: {
    request: always(),
    prompt: ({ input }) =>
      t(`¿Borro del historial los mensajes que hablan de "${input.query}"?`, `Delete the chat messages about "${input.query}" from the history?`),
  },
  async execute({ query }) {
    return run(async () => await core().history.forgetMessages(query));
  },
});

const tools = { search_history, forget_history };
export type HistoryTools = typeof tools;

export default defineDynamic(async () => ((await core().setup.getBusiness()) ? tools : null));
