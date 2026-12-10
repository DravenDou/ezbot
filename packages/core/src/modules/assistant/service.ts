import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { type Db, type DbOrTx } from "../../shared/db.ts";
import { DomainError, isUniqueViolation } from "../../shared/errors.ts";
import { positiveMoney, toNullableNumber } from "../../shared/numbers.ts";
import { normalize } from "../../shared/text.ts";
import { addDays, isDate, localClock, normalizeTime, weekdayOf, zonedInstant } from "../../shared/time.ts";
import type { SetupModule } from "../setup/index.ts";
import { documents, memories, notes, type Recurrence } from "./schema.ts";

export type Scope = "business" | "personal";
export type { Recurrence };

export type NoteView = {
  number: number;
  kind: "task" | "note";
  scope: Scope;
  text: string;
  dueOn: string | null;
  dueTime: string | null;
  remind: boolean;
  recurrence: Recurrence | null;
  status: "open" | "done" | "cancelled";
  overdue: boolean;
};

export type MemoryView = { number: number; scope: Scope; text: string; updatedAt: Date };

export type DocumentView = {
  number: number;
  media: "photo" | "document";
  fileId: string;
  mimeType: string | null;
  fileName: string | null;
  filed: boolean;
  kind: string | null;
  title: string | null;
  description: string | null;
  tags: string[];
  scope: Scope;
  documentDate: string | null;
  amount: number | null;
  expiresOn: string | null;
  caption: string | null;
  receivedAt: Date;
};

export const DOCUMENT_KINDS = ["invoice", "receipt", "warranty", "contract", "id", "other"] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];

type NoteRow = typeof notes.$inferSelect;
type DocumentRow = typeof documents.$inferSelect;

function lastDayOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Primera fecha >= `from` en que toca una repetición. */
export function occurrenceOnOrAfter(from: string, rec: Recurrence): string {
  if (rec.freq === "daily") return from;
  if (rec.freq === "weekly") {
    const days = rec.weekdays?.length ? rec.weekdays : [weekdayOf(from)];
    for (let i = 0; i < 7; i++) {
      const d = addDays(from, i);
      if (days.includes(weekdayOf(d))) return d;
    }
    return from;
  }
  const [y, m, d] = from.split("-").map(Number) as [number, number, number];
  const want = rec.day ?? d;
  const thisMonth = Math.min(want, lastDayOfMonth(y, m));
  if (thisMonth >= d) return `${y}-${String(m).padStart(2, "0")}-${String(thisMonth).padStart(2, "0")}`;
  const [ny, nm] = m === 12 ? [y + 1, 1] : [y, m + 1];
  return `${ny}-${String(nm).padStart(2, "0")}-${String(Math.min(want, lastDayOfMonth(ny, nm))).padStart(2, "0")}`;
}

/** Siguiente fecha estrictamente después de `date`. */
export function occurrenceAfter(date: string, rec: Recurrence): string {
  return occurrenceOnOrAfter(addDays(date, 1), rec);
}

function validRecurrence(rec: Recurrence | null | undefined): Recurrence | null {
  if (!rec) return null;
  if (!["daily", "weekly", "monthly"].includes(rec.freq)) throw new DomainError("VALIDATION", "recurrence.freq must be daily, weekly or monthly.");
  const weekdays = rec.freq === "weekly" && rec.weekdays?.length ? [...new Set(rec.weekdays)].sort() : undefined;
  if (weekdays?.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) throw new DomainError("VALIDATION", "weekdays go from 0 (Sunday) to 6 (Saturday).");
  const day = rec.freq === "monthly" ? rec.day : undefined;
  if (day != null && !(Number.isInteger(day) && day >= 1 && day <= 31)) throw new DomainError("VALIDATION", "recurrence.day must be 1-31.");
  return { freq: rec.freq, ...(weekdays ? { weekdays } : {}), ...(day != null ? { day } : {}) };
}

type Deps = { db: Db; setup: SetupModule };

export function createAssistantModule({ db, setup }: Deps) {
  async function clock(tx: DbOrTx = db) {
    const config = await setup.requireBusiness(tx);
    return { timezone: config.timezone, ...localClock(new Date(), config.timezone) };
  }

  function noteView(row: NoteRow, today: string): NoteView {
    return {
      number: row.number,
      kind: row.kind as NoteView["kind"],
      scope: row.scope as Scope,
      text: row.text,
      dueOn: row.dueOn,
      dueTime: row.dueTime,
      remind: row.remindAt !== null,
      recurrence: row.recurrence ?? null,
      status: row.status as NoteView["status"],
      overdue: row.status === "open" && row.kind === "task" && row.dueOn !== null && row.dueOn < today,
    };
  }

  /** Fecha y hora locales dentro de `minutes` minutos. */
  function relative(minutes: number, timezone: string): { dueOn: string; dueTime: string } {
    if (!Number.isFinite(minutes) || minutes <= 0 || minutes > 60 * 24 * 366) throw new DomainError("VALIDATION", "inMinutes must be positive.");
    const at = localClock(new Date(Date.now() + minutes * 60_000), timezone);
    return { dueOn: at.date, dueTime: at.time };
  }

  /** Instante del aviso: la hora pedida del día, o null si no hay hora. */
  function remindInstant(dueOn: string | null, dueTime: string | null, timezone: string): Date | null {
    return dueOn && dueTime ? zonedInstant(dueOn, dueTime, timezone) : null;
  }

  // ---------- Pendientes y notas ----------

  async function addNote(input: {
    text: string;
    kind?: "task" | "note";
    scope?: Scope;
    dueOn?: string | null;
    dueTime?: string | null;
    /** Avisar a la hora indicada (por defecto sí, si hay hora). */
    remind?: boolean;
    recurrence?: Recurrence | null;
    /** "En 2 horas": se calcula con la hora exacta del servidor en vez de dueOn/dueTime. */
    inMinutes?: number | null;
  }): Promise<NoteView> {
    const text = input.text.trim();
    if (!text) throw new DomainError("VALIDATION", "The note is empty.");
    const kind = input.kind ?? "task";
    const now = await clock();
    if (input.inMinutes != null) input = { ...input, ...relative(input.inMinutes, now.timezone) };
    const recurrence = kind === "task" ? validRecurrence(input.recurrence) : null;
    const dueTime = input.dueTime ? normalizeTime(input.dueTime) : null;
    if (input.dueTime && !dueTime) throw new DomainError("VALIDATION", "dueTime must be HH:MM (24 h).");
    if (input.dueOn && !isDate(input.dueOn)) throw new DomainError("VALIDATION", "dueOn must be YYYY-MM-DD.");
    let dueOn = kind === "task" ? (input.dueOn ?? (dueTime || recurrence ? now.date : null)) : null;
    if (recurrence && dueOn) {
      dueOn = occurrenceOnOrAfter(dueOn, recurrence);
      // Una repetición cuya hora de hoy ya pasó empieza en la siguiente.
      if (dueOn === now.date && dueTime && dueTime <= now.time) dueOn = occurrenceAfter(dueOn, recurrence);
    }
    const remindAt = kind === "task" && input.remind !== false ? remindInstant(dueOn, dueTime, now.timezone) : null;
    const [row] = await db
      .insert(notes)
      .values({ kind, scope: input.scope ?? "business", text, dueOn, dueTime: kind === "task" ? dueTime : null, remindAt, recurrence })
      .returning();
    return noteView(row!, now.date);
  }

  type NotesView = "today" | "upcoming" | "open" | "notes" | "done";

  /**
   * today: lo vencido, lo de hoy y lo sin fecha. upcoming: lo de los próximos `days` días.
   * open: todo lo pendiente. notes: notas sueltas. done: lo terminado en la última semana.
   */
  async function listNotes(filter: { view?: NotesView; scope?: Scope; days?: number; limit?: number } = {}) {
    const now = await clock();
    const view = filter.view ?? "today";
    const scope = filter.scope ? eq(notes.scope, filter.scope) : undefined;
    const open = and(eq(notes.status, "open"), eq(notes.kind, "task"));
    const where = {
      today: and(open, sql`(${notes.dueOn} is null or ${notes.dueOn} <= ${now.date}::date)`),
      upcoming: and(open, sql`${notes.dueOn} > ${now.date}::date and ${notes.dueOn} <= ${addDays(now.date, filter.days ?? 7)}::date`),
      open,
      notes: and(eq(notes.status, "open"), eq(notes.kind, "note")),
      done: and(eq(notes.status, "done"), sql`${notes.doneAt} >= now() - interval '7 days'`),
    }[view];
    const rows = await db
      .select()
      .from(notes)
      .where(and(where, scope))
      .orderBy(
        view === "done" ? desc(notes.doneAt) : sql`${notes.dueOn} asc nulls last`,
        sql`${notes.dueTime} asc nulls last`,
        asc(notes.number),
      )
      .limit(filter.limit ?? 50);
    return { date: now.date, time: now.time, view, items: rows.map((r) => noteView(r, now.date)) };
  }

  async function findNoteRow(ref: { number?: number; query?: string }, statuses: string[] = ["open"]): Promise<NoteRow> {
    if (ref.number != null) {
      const [row] = await db.select().from(notes).where(eq(notes.number, ref.number));
      if (!row) throw new DomainError("NOT_FOUND", `There is no note #${ref.number}.`);
      return row;
    }
    const q = ref.query?.trim();
    if (!q) throw new DomainError("VALIDATION", "Say which note (its number or a few words of it).");
    const score = sql<number>`greatest(word_similarity(${q}, ${notes.text}), similarity(${notes.text}, ${q}))`;
    const rows = await db
      .select({ row: notes, score })
      .from(notes)
      .where(and(inArray(notes.status, statuses), sql`(${score} >= 0.35 or ${notes.text} ilike ${`%${q}%`})`))
      .orderBy(desc(score), desc(notes.createdAt))
      .limit(5);
    if (rows.length === 0) throw new DomainError("NOT_FOUND", `No note matches "${q}".`);
    const [best, second] = rows;
    if (second && second.score >= best!.score - 0.05 && normalize(best!.row.text) !== normalize(q)) {
      throw new DomainError("VALIDATION", `"${q}" matches more than one note. Use the number.`, {
        candidates: rows.map((r) => ({ number: r.row.number, text: r.row.text })),
      });
    }
    return best!.row;
  }

  /** Cambia un pendiente: marcarlo hecho, reabrirlo, cancelarlo, reprogramarlo o corregir el texto. */
  async function updateNote(
    ref: { number?: number; query?: string },
    changes: {
      done?: boolean;
      cancel?: boolean;
      text?: string;
      scope?: Scope;
      dueOn?: string | null;
      dueTime?: string | null;
      remind?: boolean;
      recurrence?: Recurrence | null;
      inMinutes?: number | null;
    },
  ): Promise<NoteView & { nextOn?: string | null }> {
    const now = await clock();
    if (changes.inMinutes != null) changes = { ...changes, ...relative(changes.inMinutes, now.timezone) };
    const statuses = changes.done === false ? ["done", "cancelled"] : ["open"];
    const row = await findNoteRow(ref, ref.number != null ? ["open", "done", "cancelled"] : statuses);
    const patch: Partial<typeof notes.$inferInsert> = {};
    if (changes.text !== undefined) {
      if (!changes.text.trim()) throw new DomainError("VALIDATION", "The note is empty.");
      patch.text = changes.text.trim();
    }
    if (changes.scope) patch.scope = changes.scope;
    if (changes.cancel) patch.status = "cancelled";

    let dueOn = changes.dueOn !== undefined ? changes.dueOn : row.dueOn;
    if (dueOn && !isDate(dueOn)) throw new DomainError("VALIDATION", "dueOn must be YYYY-MM-DD.");
    let dueTime = row.dueTime;
    if (changes.dueTime !== undefined) {
      dueTime = changes.dueTime ? normalizeTime(changes.dueTime) : null;
      if (changes.dueTime && !dueTime) throw new DomainError("VALIDATION", "dueTime must be HH:MM (24 h).");
      if (dueTime && !dueOn) dueOn = now.date;
    }
    const recurrence = changes.recurrence !== undefined ? validRecurrence(changes.recurrence) : (row.recurrence ?? null);
    if (changes.recurrence !== undefined) patch.recurrence = recurrence;

    if (changes.done === true) {
      if (recurrence) {
        // Una repetición sigue abierta: pasa a la siguiente fecha.
        dueOn = occurrenceAfter(dueOn && dueOn > now.date ? dueOn : now.date, recurrence);
        patch.lastDoneOn = now.date;
      } else {
        patch.status = "done";
        patch.doneAt = new Date();
      }
    } else if (changes.done === false) {
      patch.status = "open";
      patch.doneAt = null;
    }

    const scheduleChanged = dueOn !== row.dueOn || dueTime !== row.dueTime || changes.remind !== undefined || changes.done === true;
    if (scheduleChanged) {
      patch.dueOn = dueOn;
      patch.dueTime = dueTime;
      const wantsReminder = changes.remind ?? (row.remindAt !== null || (changes.dueTime != null && row.dueTime === null));
      patch.remindAt = wantsReminder ? remindInstant(dueOn, dueTime, now.timezone) : null;
      patch.remindedAt = null;
    }
    const [updated] = await db.update(notes).set(patch).where(eq(notes.id, row.id)).returning();
    const view = noteView(updated!, now.date);
    return changes.done === true && recurrence ? { ...view, nextOn: updated!.dueOn } : view;
  }

  /** Posterga el aviso `minutes` minutos (botón "⏰ +1 h"). */
  async function snoozeNote(number: number, minutes = 60): Promise<NoteView> {
    const now = await clock();
    const [row] = await db
      .update(notes)
      .set({ remindAt: new Date(Date.now() + minutes * 60_000), remindedAt: null })
      .where(and(eq(notes.number, number), eq(notes.status, "open")))
      .returning();
    if (!row) throw new DomainError("NOT_FOUND", `There is no open note #${number}.`);
    return noteView(row, now.date);
  }

  /**
   * Toma los avisos que ya tocan y los marca como enviados en la misma sentencia (SKIP LOCKED: dos réplicas
   * no mandan el mismo). Antes mueve a su próxima fecha las repeticiones que quedaron atrás sin hacerse.
   */
  async function claimDueReminders(): Promise<NoteView[]> {
    const config = await setup.getBusiness();
    if (!config) return [];
    const now = localClock(new Date(), config.timezone);
    const stale = await db
      .select()
      .from(notes)
      .where(and(eq(notes.status, "open"), sql`${notes.recurrence} is not null`, sql`${notes.dueOn} < ${now.date}::date`));
    for (const row of stale) {
      // Si la hora de hoy ya pasó (el bot estuvo apagado), avisa ahora en lugar de saltarse el día.
      const next = occurrenceOnOrAfter(now.date, row.recurrence!);
      await db
        .update(notes)
        .set({ dueOn: next, remindAt: row.remindAt ? remindInstant(next, row.dueTime, config.timezone) : null, remindedAt: null })
        .where(eq(notes.id, row.id));
    }
    const result = await db.execute<{ id: string }>(sql`
      update ${notes} set reminded_at = now()
      where id in (
        select id from ${notes}
        where status = 'open' and remind_at is not null and remind_at <= now() and reminded_at is null
        order by remind_at limit 20
        for update skip locked
      )
      returning id`);
    const ids = result.rows.map((r) => r.id);
    if (ids.length === 0) return [];
    const rows = await db.select().from(notes).where(inArray(notes.id, ids)).orderBy(asc(notes.remindAt));
    return rows.map((r) => noteView(r, now.date));
  }

  /** Si no se pudo mandar un aviso, se vuelve a intentar en la próxima vuelta. */
  async function releaseReminder(number: number) {
    await db.update(notes).set({ remindedAt: null }).where(eq(notes.number, number));
  }

  /** Pendientes del día (vencidos, de hoy y sin fecha), para el briefing y el cierre. */
  async function agenda(options: { scope?: Scope } = {}) {
    const { date, items } = await listNotes({ view: "today", scope: options.scope, limit: 30 });
    return {
      date,
      today: items.filter((n) => n.dueOn === date),
      overdue: items.filter((n) => n.overdue),
      undated: items.filter((n) => n.dueOn === null),
    };
  }

  // ---------- Memoria ----------

  async function remember(input: { text: string; scope?: Scope; replaces?: number | null }): Promise<MemoryView> {
    const text = input.text.trim();
    if (!text) throw new DomainError("VALIDATION", "Nothing to remember.");
    if (text.length > 500) throw new DomainError("VALIDATION", "Keep each memory under 500 characters.");
    if (input.replaces != null) {
      const [row] = await db
        .update(memories)
        .set({ text, updatedAt: new Date(), ...(input.scope ? { scope: input.scope } : {}) })
        .where(and(eq(memories.number, input.replaces), isNull(memories.forgottenAt)))
        .returning();
      if (!row) throw new DomainError("NOT_FOUND", `There is no memory #${input.replaces}.`);
      return memoryView(row);
    }
    const active = await db.select().from(memories).where(isNull(memories.forgottenAt));
    const same = active.find((m) => normalize(m.text) === normalize(text));
    if (same) return memoryView(same);
    if (active.length >= 200) throw new DomainError("VALIDATION", "There are 200 memories already. Forget some first.");
    const [row] = await db.insert(memories).values({ text, scope: input.scope ?? "business" }).returning();
    return memoryView(row!);
  }

  function memoryView(row: typeof memories.$inferSelect): MemoryView {
    return { number: row.number, scope: row.scope as Scope, text: row.text, updatedAt: row.updatedAt };
  }

  async function listMemories(): Promise<MemoryView[]> {
    const rows = await db.select().from(memories).where(isNull(memories.forgottenAt)).orderBy(asc(memories.number));
    return rows.map(memoryView);
  }

  async function forget(ref: { number?: number; query?: string }): Promise<MemoryView> {
    let row: typeof memories.$inferSelect | undefined;
    if (ref.number != null) {
      [row] = await db.select().from(memories).where(and(eq(memories.number, ref.number), isNull(memories.forgottenAt)));
    } else if (ref.query?.trim()) {
      const q = ref.query.trim();
      const score = sql<number>`greatest(word_similarity(${q}, ${memories.text}), similarity(${memories.text}, ${q}))`;
      [row] = (
        await db
          .select({ row: memories, score })
          .from(memories)
          .where(and(isNull(memories.forgottenAt), sql`(${score} >= 0.35 or ${memories.text} ilike ${`%${q}%`})`))
          .orderBy(desc(score))
          .limit(1)
      ).map((r) => r.row);
    }
    if (!row) throw new DomainError("NOT_FOUND", "No memory matches.");
    await db.update(memories).set({ forgottenAt: new Date() }).where(eq(memories.id, row.id));
    return memoryView(row);
  }

  // ---------- Documentos ----------

  function documentView(row: DocumentRow): DocumentView {
    return {
      number: row.number,
      media: row.media as DocumentView["media"],
      fileId: row.telegramFileId,
      mimeType: row.mimeType,
      fileName: row.fileName,
      filed: row.filed,
      kind: row.kind,
      title: row.title,
      description: row.description,
      tags: row.tags,
      scope: row.scope as Scope,
      documentDate: row.documentDate,
      amount: toNullableNumber(row.amount),
      expiresOn: row.expiresOn,
      caption: row.caption,
      receivedAt: row.createdAt,
    };
  }

  /** Registra un archivo que llegó por Telegram. Si ya estaba (mismo archivo reenviado), devuelve el existente. */
  async function receiveFile(input: {
    chatId: string;
    fileId: string;
    fileUniqueId: string;
    media: "photo" | "document";
    mimeType?: string | null;
    fileName?: string | null;
    size?: number | null;
    caption?: string | null;
  }): Promise<DocumentView> {
    const existing = async () =>
      (await db.select().from(documents).where(and(eq(documents.fileUniqueId, input.fileUniqueId), isNull(documents.deletedAt))))[0];
    const found = await existing();
    if (found) return documentView(found);
    try {
      const [row] = await db
        .insert(documents)
        .values({
          chatId: input.chatId,
          telegramFileId: input.fileId,
          fileUniqueId: input.fileUniqueId,
          media: input.media,
          mimeType: input.mimeType ?? null,
          fileName: input.fileName ?? null,
          size: input.size ?? null,
          caption: input.caption?.trim() || null,
        })
        .returning();
      return documentView(row!);
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      const row = await existing();
      if (!row) throw error;
      return documentView(row);
    }
  }

  async function documentRow(ref: { number?: number; chatId?: string }): Promise<DocumentRow> {
    const [row] = await db
      .select()
      .from(documents)
      .where(
        and(
          isNull(documents.deletedAt),
          ref.number != null ? eq(documents.number, ref.number) : ref.chatId ? eq(documents.chatId, ref.chatId) : undefined,
        ),
      )
      .orderBy(desc(documents.createdAt))
      .limit(1);
    if (!row) throw new DomainError("NOT_FOUND", ref.number != null ? `There is no document #${ref.number}.` : "No file has been received yet.");
    return row;
  }

  /** Archiva un documento: título, tipo, etiquetas y datos útiles para encontrarlo después. */
  async function fileDocument(
    ref: { number?: number; chatId?: string },
    input: {
      title: string;
      kind?: DocumentKind;
      description?: string | null;
      tags?: string[];
      scope?: Scope;
      documentDate?: string | null;
      amount?: number | null;
      expiresOn?: string | null;
    },
  ): Promise<DocumentView> {
    const title = input.title.trim();
    if (!title) throw new DomainError("VALIDATION", "A document needs a title.");
    for (const [name, value] of [["documentDate", input.documentDate], ["expiresOn", input.expiresOn]] as const) {
      if (value && !isDate(value)) throw new DomainError("VALIDATION", `${name} must be YYYY-MM-DD.`);
    }
    const row = await documentRow(ref);
    const tags = [...new Set((input.tags ?? []).map((t) => t.trim().toLowerCase()).filter(Boolean))].slice(0, 12);
    const [updated] = await db
      .update(documents)
      .set({
        filed: true,
        title,
        kind: input.kind ?? row.kind ?? "other",
        description: input.description?.trim() || row.description,
        tags: tags.length ? tags : row.tags,
        scope: input.scope ?? (row.scope as Scope),
        documentDate: input.documentDate ?? row.documentDate,
        amount: input.amount != null ? String(positiveMoney(input.amount, "Amount")) : row.amount,
        expiresOn: input.expiresOn ?? row.expiresOn,
      })
      .where(eq(documents.id, row.id))
      .returning();
    return documentView(updated!);
  }

  async function findDocuments(filter: { query?: string; kind?: DocumentKind; scope?: Scope; limit?: number } = {}) {
    const q = filter.query?.trim();
    const haystack = sql`concat_ws(' ', ${documents.title}, ${documents.description}, ${documents.caption}, ${documents.fileName}, ${documents.kind}, ${documents.tags}::text)`;
    const score = q ? sql<number>`greatest(word_similarity(${q}, ${haystack}), similarity(${haystack}, ${q}))` : sql<number>`0::real`;
    const rows = await db
      .select({ row: documents, score })
      .from(documents)
      .where(
        and(
          isNull(documents.deletedAt),
          filter.kind ? eq(documents.kind, filter.kind) : undefined,
          filter.scope ? eq(documents.scope, filter.scope) : undefined,
          q ? sql`(${score} >= 0.3 or ${haystack} ilike ${`%${q}%`})` : undefined,
        ),
      )
      .orderBy(desc(documents.filed), desc(score), desc(documents.createdAt))
      .limit(filter.limit ?? 10);
    return rows.map((r) => documentView(r.row));
  }

  async function getDocument(number: number): Promise<DocumentView> {
    return documentView(await documentRow({ number }));
  }

  async function deleteDocument(number: number): Promise<DocumentView> {
    const row = await documentRow({ number });
    await db.update(documents).set({ deletedAt: new Date() }).where(eq(documents.id, row.id));
    return documentView(row);
  }

  /** Garantías y contratos que vencen en los próximos `days` días. */
  async function expiringDocuments(days = 30): Promise<DocumentView[]> {
    const now = await clock();
    const rows = await db
      .select()
      .from(documents)
      .where(
        and(
          isNull(documents.deletedAt),
          sql`${documents.expiresOn} between ${now.date}::date and ${addDays(now.date, days)}::date`,
        ),
      )
      .orderBy(asc(documents.expiresOn));
    return rows.map(documentView);
  }

  return {
    clock,
    addNote,
    listNotes,
    updateNote,
    snoozeNote,
    claimDueReminders,
    releaseReminder,
    agenda,
    remember,
    listMemories,
    forget,
    receiveFile,
    fileDocument,
    findDocuments,
    getDocument,
    deleteDocument,
    expiringDocuments,
  };
}

export type AssistantModule = ReturnType<typeof createAssistantModule>;
