import { and, asc, desc, eq, inArray, lte, sql } from "drizzle-orm";
import { inTx, type Db, type DbOrTx, type Tx } from "../../shared/db.ts";
import { DomainError } from "../../shared/errors.ts";
import type { EventBus } from "../../shared/events.ts";
import { money, positiveMoney, round, toNumber } from "../../shared/numbers.ts";
import { localDateParts } from "../../shared/text.ts";
import { matchListValue } from "../../shared/lists.ts";
import { SYSTEM_CATEGORY_KEYS, type Attributes, type SetupModule } from "../setup/index.ts";
import { createOwnerMoney } from "./owner.ts";
import { recurringTransactions, transactions } from "./schema.ts";

export type TransactionKind = "income" | "expense";

export type TransactionView = {
  id: string;
  number: number;
  kind: TransactionKind;
  category: { id: string; name: string };
  amount: number;
  occurredOn: string;
  description: string | null;
  paymentMethod: string | null;
  attributes: Attributes;
  source: "manual" | "sale" | "purchase" | "recurring";
  sourceId: string | null;
  status: "active" | "voided";
  voidReason: string | null;
  createdAt: Date;
};

export type RecurringView = {
  id: string;
  number: number;
  kind: TransactionKind;
  category: { id: string; name: string };
  amount: number;
  description: string;
  paymentMethod: string | null;
  frequency: "monthly" | "weekly";
  dayOfMonth: number | null;
  nextOn: string;
  lastRunOn: string | null;
  active: boolean;
};

/** Último día del mes de una fecha YYYY-MM. */
function lastDayOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Fecha del día `day` en el mes de `year`-`month` (1-12), usando el último día si el mes es más corto. */
function dayInMonth(year: number, month: number, day: number): string {
  const d = Math.min(day, lastDayOfMonth(year, month));
  return `${year}-${String(month).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** Siguiente fecha de un movimiento fijo después de `date`. */
export function nextOccurrence(date: string, frequency: "monthly" | "weekly", dayOfMonth: number | null): string {
  if (frequency === "weekly") {
    const d = new Date(`${date}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + 7);
    return d.toISOString().slice(0, 10);
  }
  const [y, m] = date.split("-").map(Number) as [number, number];
  const day = dayOfMonth ?? Number(date.slice(8, 10));
  return m === 12 ? dayInMonth(y + 1, 1, day) : dayInMonth(y, m + 1, day);
}

/** Primera fecha de un gasto fijo del día `day` de cada mes, estrictamente después de hoy. */
export function firstMonthlyOn(today: string, day: number): string {
  const [y, m] = today.split("-").map(Number) as [number, number];
  const thisMonth = dayInMonth(y, m, day);
  return thisMonth > today ? thisMonth : nextOccurrence(thisMonth, "monthly", day);
}

/** Un movimiento fijo que estuvo semanas sin correr no registra más de esto de una vez. */
const MAX_CATCH_UP = 12;

type Deps = { db: Db; bus: EventBus; setup: SetupModule };

export function createFinanceModule({ db, bus, setup }: Deps) {
  async function recordTransaction(
    input: {
      kind: TransactionKind;
      category: string;
      amount: number;
      occurredOn?: string | null;
      description?: string | null;
      paymentMethod?: string | null;
      attributes?: Record<string, unknown>;
    },
    outerTx?: Tx,
  ): Promise<TransactionView> {
    // Se valida el monto ya redondeado a 2 decimales (0.004 se guardaría como 0.00 y violaría el CHECK > 0).
    const amount = positiveMoney(input.amount, "Amount");
    return inTx(db, outerTx, async (tx) => {
      const config = await setup.requireModule("finance", tx);
      const category = await setup.resolveCategory(input.kind, input.category, tx);
      const attributes = await setup.validateAttributes("transaction", input.attributes ?? {}, { tx });
      const paymentMethod = input.paymentMethod ? matchListValue(input.paymentMethod, config.paymentMethods, "payment method") : null;
      const occurredOn = input.occurredOn ?? localDateParts(new Date(), config.timezone).date;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(occurredOn)) throw new DomainError("VALIDATION", "occurredOn must be YYYY-MM-DD.");
      return insert(tx, {
        kind: input.kind,
        categoryId: category.id,
        categoryName: category.name,
        amount,
        occurredOn,
        description: input.description ?? null,
        paymentMethod,
        attributes,
        source: "manual",
        sourceId: null,
      });
    });
  }

  async function voidTransaction(ref: { id?: string; number?: number; last?: boolean }, reason: string | null, outerTx?: Tx) {
    return inTx(db, outerTx, async (tx) => {
      await setup.requireModule("finance", tx);
      const row = await findRow(tx, ref);
      if (row.source !== "manual" && row.source !== "recurring") {
        throw new DomainError("VALIDATION", `This movement comes from a ${row.source}. Void the ${row.source} instead.`, {
          source: row.source,
          sourceId: row.sourceId,
        });
      }
      return markVoided(tx, row, reason);
    });
  }

  async function getTransaction(id: string, tx: DbOrTx = db): Promise<TransactionView> {
    const [row] = await tx.select().from(transactions).where(eq(transactions.id, id));
    if (!row) throw new DomainError("NOT_FOUND", "Transaction not found.", { id });
    return toView(row, tx);
  }

  async function listTransactions(filter: { from?: string; to?: string; kind?: TransactionKind; limit?: number } = {}, tx: DbOrTx = db) {
    const rows = await tx
      .select()
      .from(transactions)
      .where(
        and(
          filter.kind ? eq(transactions.kind, filter.kind) : undefined,
          filter.from ? sql`${transactions.occurredOn} >= ${filter.from}::date` : undefined,
          filter.to ? sql`${transactions.occurredOn} <= ${filter.to}::date` : undefined,
        ),
      )
      .orderBy(desc(transactions.occurredOn), desc(transactions.createdAt))
      .limit(filter.limit ?? 50);
    const names = await categoryNames(tx);
    return rows.map((r) => toViewSync(r, names));
  }

  /** Resumen entre fechas (inclusive). Sin fechas: el mes actual en la zona del negocio. */
  async function summary(range: { from?: string; to?: string } = {}, tx: DbOrTx = db) {
    const config = await setup.requireModule("finance", tx);
    const today = localDateParts(new Date(), config.timezone).date;
    const from = range.from ?? `${today.slice(0, 7)}-01`;
    const to = range.to ?? today;
    const where = and(eq(transactions.status, "active"), sql`${transactions.occurredOn} between ${from}::date and ${to}::date`);

    const byCategory = await tx
      .select({ kind: transactions.kind, categoryId: transactions.categoryId, total: sql<string>`sum(${transactions.amount})`, count: sql<number>`count(*)::int` })
      .from(transactions)
      .where(where)
      .groupBy(transactions.kind, transactions.categoryId);
    const byDay = await tx
      .select({ day: sql<string>`${transactions.occurredOn}::text`, kind: transactions.kind, total: sql<string>`sum(${transactions.amount})` })
      .from(transactions)
      .where(where)
      .groupBy(transactions.occurredOn, transactions.kind)
      .orderBy(transactions.occurredOn);

    const names = await categoryNames(tx);
    const income = byCategory.filter((r) => r.kind === "income");
    const expense = byCategory.filter((r) => r.kind === "expense");
    const sum = (rows: { total: string }[]) => round(rows.reduce((a, r) => a + toNumber(r.total), 0), 2);
    const describe = (rows: typeof byCategory) =>
      rows
        .map((r) => ({ categoryId: r.categoryId, category: names.get(r.categoryId) ?? "?", total: toNumber(r.total), count: r.count }))
        .sort((a, b) => b.total - a.total);

    const days = new Map<string, { day: string; income: number; expense: number }>();
    for (const r of byDay) {
      const d = days.get(r.day) ?? { day: r.day, income: 0, expense: 0 };
      d[r.kind as TransactionKind] = toNumber(r.total);
      days.set(r.day, d);
    }

    const totalIncome = sum(income);
    const totalExpense = sum(expense);
    return {
      from,
      to,
      currency: config.currency,
      income: totalIncome,
      expense: totalExpense,
      balance: round(totalIncome - totalExpense, 2),
      /** Retiros del dueño: no son gasto (no tocan el balance), pero salen de la caja. */
      ownerDraws: await owner.ownerDrawsTotal(from, to, tx),
      incomeByCategory: describe(income),
      expenseByCategory: describe(expense),
      byDay: [...days.values()],
    };
  }

  // ---------- Gastos e ingresos fijos ----------

  async function addRecurring(
    input: {
      kind?: TransactionKind;
      category: string;
      amount: number;
      description: string;
      paymentMethod?: string | null;
      frequency?: "monthly" | "weekly";
      /** Día del mes (1-31) para los mensuales. */
      dayOfMonth?: number | null;
      /** Primera fecha (YYYY-MM-DD, hoy o después). Por defecto: la próxima vez que toque, después de hoy. */
      startOn?: string | null;
    },
    outerTx?: Tx,
  ): Promise<RecurringView> {
    const amount = positiveMoney(input.amount, "Amount");
    const kind = input.kind ?? "expense";
    const frequency = input.frequency ?? "monthly";
    const description = input.description.trim();
    if (!description) throw new DomainError("VALIDATION", "A recurring movement needs a description (rent, salary...).");
    if (input.dayOfMonth != null && !(Number.isInteger(input.dayOfMonth) && input.dayOfMonth >= 1 && input.dayOfMonth <= 31)) {
      throw new DomainError("VALIDATION", "dayOfMonth must be between 1 and 31.");
    }
    return inTx(db, outerTx, async (tx) => {
      const config = await setup.requireModule("finance", tx);
      const today = localDateParts(new Date(), config.timezone).date;
      const category = await setup.resolveCategory(kind, input.category, tx);
      const paymentMethod = input.paymentMethod ? matchListValue(input.paymentMethod, config.paymentMethods, "payment method") : null;
      if (input.startOn && !/^\d{4}-\d{2}-\d{2}$/.test(input.startOn)) throw new DomainError("VALIDATION", "startOn must be YYYY-MM-DD.");
      if (input.startOn && input.startOn < today) throw new DomainError("VALIDATION", "startOn cannot be in the past.", { today });
      const dayOfMonth = frequency === "monthly" ? (input.dayOfMonth ?? (input.startOn ? Number(input.startOn.slice(8, 10)) : Number(today.slice(8, 10)))) : null;
      const nextOn =
        input.startOn ?? (frequency === "monthly" ? firstMonthlyOn(today, dayOfMonth!) : nextOccurrence(today, "weekly", null));
      const [row] = await tx
        .insert(recurringTransactions)
        .values({ kind, categoryId: category.id, amount: money(amount), description, paymentMethod, frequency, dayOfMonth, nextOn })
        .returning();
      await bus.publish(tx, "recurring.added", { recurringId: row!.id, kind, amount, description, frequency, nextOn });
      return recurringView(row!, new Map([[category.id, category.name]]));
    });
  }

  async function listRecurring(options: { includeInactive?: boolean } = {}, tx: DbOrTx = db): Promise<RecurringView[]> {
    const rows = await tx
      .select()
      .from(recurringTransactions)
      .where(options.includeInactive ? undefined : eq(recurringTransactions.active, true))
      .orderBy(asc(recurringTransactions.nextOn), asc(recurringTransactions.number));
    const names = await categoryNames(tx);
    return rows.map((r) => recurringView(r, names));
  }

  /** Los fijos que tocan entre hoy y `days` días (para avisar antes). */
  async function upcomingRecurring(days = 3, tx: DbOrTx = db): Promise<RecurringView[]> {
    const config = await setup.requireModule("finance", tx);
    const today = localDateParts(new Date(), config.timezone).date;
    const until = new Date(`${today}T00:00:00Z`);
    until.setUTCDate(until.getUTCDate() + days);
    const limit = until.toISOString().slice(0, 10);
    return (await listRecurring({}, tx)).filter((r) => r.nextOn <= limit);
  }

  async function cancelRecurring(ref: { number?: number; description?: string }, outerTx?: Tx): Promise<RecurringView> {
    return inTx(db, outerTx, async (tx) => {
      await setup.requireModule("finance", tx);
      const active = await tx.select().from(recurringTransactions).where(eq(recurringTransactions.active, true)).for("update");
      const row =
        ref.number !== undefined
          ? active.find((r) => r.number === ref.number)
          : ref.description
            ? active.find((r) => r.description.toLowerCase() === ref.description!.trim().toLowerCase()) ??
              active.find((r) => r.description.toLowerCase().includes(ref.description!.trim().toLowerCase()))
            : undefined;
      if (!row) throw new DomainError("NOT_FOUND", "Recurring movement not found.", { ref, active: active.map((r) => `#${r.number} ${r.description}`) });
      const [updated] = await tx
        .update(recurringTransactions)
        .set({ active: false, cancelledAt: new Date() })
        .where(eq(recurringTransactions.id, row.id))
        .returning();
      await bus.publish(tx, "recurring.cancelled", { recurringId: row.id, description: row.description, amount: toNumber(row.amount) });
      return recurringView(updated!, await categoryNames(tx));
    });
  }

  /**
   * Registra los fijos que ya tocan (hasta hoy, en la zona del negocio) y avanza su próxima fecha.
   * Si estuvo sin correr varias fechas, registra cada una. Seguro de llamar varias veces: lo registrado no se repite.
   */
  async function runDueRecurring(outerTx?: Tx): Promise<{ recurring: RecurringView; transaction: TransactionView }[]> {
    return inTx(db, outerTx, async (tx) => {
      const config = await setup.getBusiness(tx);
      if (!config?.modules.includes("finance")) return [];
      const today = localDateParts(new Date(), config.timezone).date;
      const due = await tx
        .select()
        .from(recurringTransactions)
        .where(and(eq(recurringTransactions.active, true), lte(recurringTransactions.nextOn, today)))
        .orderBy(asc(recurringTransactions.nextOn))
        .for("update", { skipLocked: true });
      const names = await categoryNames(tx);
      const recorded: { recurring: RecurringView; transaction: TransactionView }[] = [];
      for (const row of due) {
        let next = row.nextOn;
        let lastRun = row.lastRunOn;
        for (let i = 0; next <= today && i < MAX_CATCH_UP; i++) {
          const transaction = await insert(tx, {
            kind: row.kind as TransactionKind,
            categoryId: row.categoryId,
            categoryName: names.get(row.categoryId) ?? "?",
            amount: toNumber(row.amount),
            occurredOn: next,
            description: row.description,
            paymentMethod: row.paymentMethod,
            attributes: {},
            source: "recurring",
            sourceId: row.id,
          });
          lastRun = next;
          next = nextOccurrence(next, row.frequency as "monthly" | "weekly", row.dayOfMonth);
          recorded.push({ recurring: recurringView({ ...row, nextOn: next, lastRunOn: lastRun }, names), transaction });
        }
        // Si quedó atrasado más de MAX_CATCH_UP veces, salta a la próxima fecha futura.
        while (next <= today) next = nextOccurrence(next, row.frequency as "monthly" | "weekly", row.dayOfMonth);
        await tx.update(recurringTransactions).set({ nextOn: next, lastRunOn: lastRun }).where(eq(recurringTransactions.id, row.id));
      }
      return recorded;
    });
  }

  function recurringView(row: typeof recurringTransactions.$inferSelect, names: Map<string, string>): RecurringView {
    return {
      id: row.id,
      number: row.number,
      kind: row.kind as TransactionKind,
      category: { id: row.categoryId, name: names.get(row.categoryId) ?? "?" },
      amount: toNumber(row.amount),
      description: row.description,
      paymentMethod: row.paymentMethod,
      frequency: row.frequency as RecurringView["frequency"],
      dayOfMonth: row.dayOfMonth,
      nextOn: row.nextOn,
      lastRunOn: row.lastRunOn,
      active: row.active,
    };
  }

  /** Reacciones a eventos de otros módulos: ventas e compras se reflejan solas en finanzas. */
  function registerEventHandlers() {
    bus.on("sale.created", async (tx, { payload }) => {
      const config = await setup.getBusiness(tx);
      if (!config?.modules.includes("finance")) return;
      // Una venta de 0.00 (regalo, muestra) no mueve plata: no hay ingreso que registrar (el CHECK exige monto > 0).
      if (!(round(payload.total, 2) > 0)) return;
      const category = await setup.ensureSystemCategory("income", SYSTEM_CATEGORY_KEYS.salesIncome, tx);
      await insert(tx, {
        kind: "income",
        categoryId: category.id,
        categoryName: category.name,
        amount: payload.total,
        occurredOn: localDateParts(new Date(), config.timezone).date,
        description: config.locale === "es" ? `Venta #${payload.number}` : `Sale #${payload.number}`,
        paymentMethod: payload.paymentMethod,
        attributes: {},
        source: "sale",
        sourceId: payload.saleId,
      });
    });

    bus.on("purchase.recorded", async (tx, { payload }) => {
      const config = await setup.getBusiness(tx);
      if (!config?.modules.includes("finance")) return;
      // Igual que en ventas: una compra de 0.00 no genera gasto.
      if (!(round(payload.total, 2) > 0)) return;
      const category = await setup.ensureSystemCategory("expense", SYSTEM_CATEGORY_KEYS.purchasesExpense, tx);
      const who = payload.supplier ? (config.locale === "es" ? ` a ${payload.supplier}` : ` from ${payload.supplier}`) : "";
      await insert(tx, {
        kind: "expense",
        categoryId: category.id,
        categoryName: category.name,
        amount: payload.total,
        occurredOn: payload.occurredOn,
        description: (config.locale === "es" ? "Compra" : "Purchase") + who,
        paymentMethod: payload.paymentMethod,
        attributes: {},
        source: "purchase",
        sourceId: payload.purchaseId,
      });
    });

    const voidLinked = (source: "sale" | "purchase") => async (tx: Tx, sourceId: string, reason: string | null) => {
      const rows = await tx
        .select()
        .from(transactions)
        .where(and(eq(transactions.source, source), eq(transactions.sourceId, sourceId), eq(transactions.status, "active")));
      for (const row of rows) await markVoided(tx, row, reason);
    };
    bus.on("sale.voided", (tx, { payload }) => voidLinked("sale")(tx, payload.saleId, payload.reason));
    bus.on("purchase.voided", (tx, { payload }) => voidLinked("purchase")(tx, payload.purchaseId, payload.reason));
  }

  // ---------- internos ----------

  async function insert(
    tx: Tx,
    v: {
      kind: TransactionKind;
      categoryId: string;
      categoryName: string;
      amount: number;
      occurredOn: string;
      description: string | null;
      paymentMethod: string | null;
      attributes: Attributes;
      source: TransactionView["source"];
      sourceId: string | null;
    },
  ): Promise<TransactionView> {
    const [row] = await tx
      .insert(transactions)
      .values({
        kind: v.kind,
        categoryId: v.categoryId,
        amount: money(v.amount),
        occurredOn: v.occurredOn,
        description: v.description,
        paymentMethod: v.paymentMethod,
        attributes: v.attributes,
        source: v.source,
        sourceId: v.sourceId,
      })
      .returning();
    await bus.publish(tx, "transaction.recorded", {
      transactionId: row!.id,
      kind: v.kind,
      amount: v.amount,
      categoryName: v.categoryName,
      description: v.description,
      source: v.source,
    });
    return toView(row!, tx);
  }

  async function markVoided(tx: Tx, row: typeof transactions.$inferSelect, reason: string | null) {
    if (row.status === "voided") throw new DomainError("ALREADY_VOIDED", `Movement #${row.number} was already voided.`);
    await tx.update(transactions).set({ status: "voided", voidReason: reason, voidedAt: new Date() }).where(eq(transactions.id, row.id));
    await bus.publish(tx, "transaction.voided", { transactionId: row.id, kind: row.kind as TransactionKind, amount: toNumber(row.amount), reason });
    return getTransaction(row.id, tx);
  }

  async function findRow(tx: Tx, ref: { id?: string; number?: number; last?: boolean }) {
    const q = tx.select().from(transactions);
    const [row] = ref.id
      ? await q.where(eq(transactions.id, ref.id)).for("update")
      : ref.number !== undefined
        ? await q.where(eq(transactions.number, ref.number)).for("update")
        : await q.where(and(eq(transactions.status, "active"), inArray(transactions.source, ["manual", "recurring"]))).orderBy(desc(transactions.createdAt)).limit(1).for("update");
    if (!row) throw new DomainError("NOT_FOUND", "Movement not found.", { ref });
    return row;
  }

  async function categoryNames(tx: DbOrTx) {
    const all = [...(await setup.listCategories("income", tx)), ...(await setup.listCategories("expense", tx))];
    return new Map(all.map((c) => [c.id, c.name]));
  }

  async function toView(row: typeof transactions.$inferSelect, tx: DbOrTx): Promise<TransactionView> {
    return toViewSync(row, await categoryNames(tx));
  }

  function toViewSync(row: typeof transactions.$inferSelect, names: Map<string, string>): TransactionView {
    return {
      id: row.id,
      number: row.number,
      kind: row.kind as TransactionKind,
      category: { id: row.categoryId, name: names.get(row.categoryId) ?? "?" },
      amount: toNumber(row.amount),
      occurredOn: row.occurredOn,
      description: row.description,
      paymentMethod: row.paymentMethod,
      attributes: row.attributes,
      source: row.source as TransactionView["source"],
      sourceId: row.sourceId,
      status: row.status as TransactionView["status"],
      voidReason: row.voidReason,
      createdAt: row.createdAt,
    };
  }

  /** Gastos fijos que todavía tocan entre hoy y `until` (contando cada repetición semanal). */
  async function fixedExpensesUntil(until: string, tx: DbOrTx = db): Promise<number> {
    let total = 0;
    for (const r of await listRecurring({}, tx)) {
      if (r.kind !== "expense") continue;
      for (let on = r.nextOn, i = 0; on <= until && i < 60; on = nextOccurrence(on, r.frequency, r.dayOfMonth), i++) total += r.amount;
    }
    return round(total, 2);
  }

  const owner = createOwnerMoney({
    db,
    bus,
    setup,
    profit: async (from, to, tx) => (await summary({ from, to }, tx)).balance,
    fixedExpensesUntil,
  });

  return {
    ...owner,
    fixedExpensesUntil,
    recordTransaction,
    voidTransaction,
    getTransaction,
    listTransactions,
    summary,
    addRecurring,
    listRecurring,
    upcomingRecurring,
    cancelRecurring,
    runDueRecurring,
    registerEventHandlers,
  };
}

export type FinanceModule = ReturnType<typeof createFinanceModule>;
