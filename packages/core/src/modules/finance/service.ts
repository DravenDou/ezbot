import { and, desc, eq, sql } from "drizzle-orm";
import { inTx, type Db, type DbOrTx, type Tx } from "../../shared/db.ts";
import { DomainError } from "../../shared/errors.ts";
import type { EventBus } from "../../shared/events.ts";
import { money, positiveMoney, round, toNumber } from "../../shared/numbers.ts";
import { localDateParts } from "../../shared/text.ts";
import { matchListValue } from "../../shared/lists.ts";
import { SYSTEM_CATEGORY_KEYS, type Attributes, type SetupModule } from "../setup/index.ts";
import { transactions } from "./schema.ts";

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
  source: "manual" | "sale" | "purchase";
  sourceId: string | null;
  status: "active" | "voided";
  voidReason: string | null;
  createdAt: Date;
};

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
      if (row.source !== "manual") {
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
      incomeByCategory: describe(income),
      expenseByCategory: describe(expense),
      byDay: [...days.values()],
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
        : await q.where(and(eq(transactions.status, "active"), eq(transactions.source, "manual"))).orderBy(desc(transactions.createdAt)).limit(1).for("update");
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

  return { recordTransaction, voidTransaction, getTransaction, listTransactions, summary, registerEventHandlers };
}

export type FinanceModule = ReturnType<typeof createFinanceModule>;
