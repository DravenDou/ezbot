import { DOCUMENT_KINDS } from "@eveproy/core";
import { defineDynamic, defineTool } from "eve/tools";
import { always } from "eve/tools/approval";
import { z } from "zod";
import { callBot } from "../lib/bot.ts";
import { chatOf } from "../lib/chat.ts";
import { core } from "../lib/core.ts";
import { t } from "../lib/locale.ts";
import { run } from "../lib/result.ts";

const scope = z
  .enum(["business", "personal"])
  .describe("business: about the business. personal: the owner's own life (family, home, health). Personal items never show in business reports.");

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const recurrence = z
  .object({
    freq: z.enum(["daily", "weekly", "monthly"]),
    weekdays: z.array(z.number().int().min(0).max(6)).optional().describe("For weekly: 0=Sunday ... 6=Saturday."),
    day: z.number().int().min(1).max(31).optional().describe("For monthly: day of the month."),
  })
  .describe("Only for things that repeat ('every Monday', 'every day at 8').");

// ---------- Pendientes y notas ----------

const add_note = defineTool({
  description:
    "Save a to-do or a note for the owner ('anota: llamar a Ferrosur mañana a las 10', 'comprar leche', 'cada lunes revisar el stock'). " +
    "A task with a time gets a reminder in the chat at that time, with Done and +1 hour buttons. Compute dates from the <clock>.",
  inputSchema: z.object({
    text: z.string().min(1).describe("Short and actionable, in the user's words: 'Llamar a Ferrosur por el cemento'."),
    kind: z.enum(["task", "note"]).optional().describe("task (default): something to do. note: information to keep (a code, an idea)."),
    scope: scope.optional(),
    dueOn: date.optional().describe("Local date (YYYY-MM-DD). Omit when the user gave no day."),
    dueTime: z.string().optional().describe("Local time HH:MM (24 h) when the user gave one; the reminder fires then."),
    inMinutes: z.number().int().positive().optional().describe("For 'en 20 minutos', 'en 2 horas': exact, instead of dueOn/dueTime."),
    remind: z.boolean().optional().describe("Default true when there is a time. false if they only want it listed."),
    recurrence: recurrence.optional(),
  }),
  async execute(input) {
    return run(async () => ({ note: await core().assistant.addNote(input) }));
  },
});

const list_notes = defineTool({
  description:
    "The owner's to-dos and notes. view=today (default): overdue, today and undated. upcoming: next `days` days. open: everything pending. notes: saved notes. done: finished this week.",
  inputSchema: z.object({
    view: z.enum(["today", "upcoming", "open", "notes", "done"]).optional(),
    scope: scope.optional().describe("Filter by business or personal; omit for both."),
    days: z.number().int().min(1).max(60).optional(),
  }),
  async execute(filter) {
    return run(async () => await core().assistant.listNotes(filter));
  },
});

const update_note = defineTool({
  description:
    "Change a to-do: mark it done ('listo lo de Ferrosur'), reopen it, cancel it, move it to another day or time, or fix its text. " +
    "Identify it by number or a few words of it. A repeating task marked done moves to its next date.",
  inputSchema: z.object({
    number: z.number().int().positive().optional(),
    query: z.string().optional().describe("A few words of the task when there is no number."),
    done: z.boolean().optional().describe("true: done. false: reopen."),
    cancel: z.boolean().optional(),
    text: z.string().optional(),
    scope: scope.optional(),
    dueOn: date.nullable().optional(),
    dueTime: z.string().nullable().optional(),
    inMinutes: z.number().int().positive().optional().describe("Move it to 'in N minutes' from now (snooze)."),
    remind: z.boolean().optional(),
    recurrence: recurrence.nullable().optional(),
  }),
  async execute({ number, query, ...changes }) {
    return run(async () => ({ note: await core().assistant.updateNote({ number, query }, changes) }));
  },
});

// ---------- Documentos ----------

const save_document = defineTool({
  description:
    "File a photo or PDF the user sent (invoice, receipt, warranty, contract, ID...) so it can be found later. " +
    "Give it a clear title and a few search tags; read what you can from the image (supplier, amount, date, warranty end).",
  inputSchema: z.object({
    number: z.number().int().positive().optional().describe("Document number from <files>; default: the last file received in this chat."),
    title: z.string().min(1).describe("'Factura Ferrosur 12/12 - cemento', 'Garantía taladro Bosch'."),
    kind: z.enum(DOCUMENT_KINDS).optional(),
    description: z.string().optional().describe("One line with the useful details."),
    tags: z.array(z.string()).max(12).optional().describe("Lowercase words to find it: supplier, product, brand."),
    scope: scope.optional(),
    documentDate: date.optional(),
    amount: z.number().positive().optional(),
    expiresOn: date.optional().describe("When a warranty or contract ends; the owner is warned before."),
  }),
  async execute({ number, ...input }, ctx) {
    return run(async () => {
      const chatId = number === undefined ? ((await chatOf(ctx)) ?? undefined) : undefined;
      return { document: await core().assistant.fileDocument({ number, chatId }, input) };
    });
  },
});

const find_documents = defineTool({
  description: "Search saved documents by words ('garantía del taladro', 'facturas de Ferrosur') or kind. Returns numbers to send with send_document.",
  inputSchema: z.object({
    query: z.string().optional(),
    kind: z.enum(DOCUMENT_KINDS).optional(),
    scope: scope.optional(),
  }),
  async execute(filter) {
    return run(async () => ({
      documents: (await core().assistant.findDocuments(filter)).map(({ fileId: _fileId, ...d }) => d),
    }));
  },
});

const send_document = defineTool({
  description: "Send a saved document back to the chat (the original photo or PDF).",
  inputSchema: z.object({ number: z.number().int().positive() }),
  async execute({ number }, ctx) {
    return run(async () => {
      const doc = await core().assistant.getDocument(number);
      const chatId = await chatOf(ctx);
      if (!chatId) return { sent: false, reason: "no chat" };
      const caption = doc.title ?? doc.caption ?? undefined;
      const sent =
        doc.media === "photo"
          ? await callBot("sendPhoto", { chat_id: chatId, photo: doc.fileId, caption })
          : await callBot("sendDocument", { chat_id: chatId, document: doc.fileId, caption });
      return sent.ok ? { sent: true, number, title: doc.title } : { sent: false, reason: sent.description };
    });
  },
});

const delete_document = defineTool({
  description: "Delete a saved document.",
  inputSchema: z.object({ number: z.number().int().positive() }),
  approval: {
    request: always(),
    prompt: ({ input }) => t(`¿Borro el documento #${input.number}?`, `Delete document #${input.number}?`),
  },
  async execute({ number }) {
    return run(async () => ({ deleted: await core().assistant.deleteDocument(number) }));
  },
});

const tools = { add_note, list_notes, update_note, save_document, find_documents, send_document, delete_document };
export type AssistantTools = typeof tools;

export default defineDynamic(async () => ((await core().setup.getBusiness()) ? tools : null));
