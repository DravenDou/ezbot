import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { inTx, type Db, type DbOrTx, type Tx } from "../../shared/db.ts";
import { DomainError } from "../../shared/errors.ts";
import type { EventBus } from "../../shared/events.ts";
import { matchListValue } from "../../shared/lists.ts";
import { money, positiveMoney, round, toNumber } from "../../shared/numbers.ts";
import { normalize } from "../../shared/text.ts";
import { addDays, isDate, localClock } from "../../shared/time.ts";
import type { SetupModule } from "../setup/index.ts";
import { ownerDraws, savingsGoals, savingsMovements } from "./schema.ts";

export type DrawView = {
  number: number;
  amount: number;
  occurredOn: string;
  description: string | null;
  paymentMethod: string | null;
  goal: { number: number; name: string } | null;
  status: "active" | "voided";
};

export type SavingsGoalView = {
  number: number;
  name: string;
  target: number;
  saved: number;
  remaining: number;
  percent: number;
  deadline: string | null;
  /** Cuánto hay que apartar por mes para llegar a tiempo (null sin fecha límite o ya cumplida). */
  perMonthToReachIt: number | null;
  status: "active" | "reached" | "cancelled";
};

type Deps = {
  db: Db;
  bus: EventBus;
  setup: SetupModule;
  /** Ganancia (ingresos - gastos) entre dos fechas. */
  profit: (from: string, to: string, tx: DbOrTx) => Promise<number>;
  /** Total de gastos fijos que tocan entre mañana y `until`. */
  fixedExpensesUntil: (until: string, tx: DbOrTx) => Promise<number>;
};

function monthsBetween(from: string, to: string): number {
  const [fy, fm] = from.split("-").map(Number) as [number, number];
  const [ty, tm] = to.split("-").map(Number) as [number, number];
  return Math.max(1, (ty - fy) * 12 + (tm - fm) + (Number(to.slice(8)) >= Number(from.slice(8)) ? 1 : 0));
}

function lastDayOfMonth(date: string): string {
  const [y, m] = date.split("-").map(Number) as [number, number];
  return `${date.slice(0, 7)}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`;
}

/** Retiros del dueño y metas de ahorro: separa la plata del negocio de la personal. */
export function createOwnerMoney({ db, bus, setup, profit, fixedExpensesUntil }: Deps) {
  async function today(tx: DbOrTx) {
    const config = await setup.requireModule("finance", tx);
    return { config, date: localClock(new Date(), config.timezone).date };
  }

  async function goalRow(tx: DbOrTx, ref: string | number, statuses = ["active", "reached"]) {
    const rows = await tx.select().from(savingsGoals).where(inArray(savingsGoals.status, statuses)).orderBy(asc(savingsGoals.number));
    const row =
      typeof ref === "number"
        ? rows.find((g) => g.number === ref)
        : (rows.find((g) => normalize(g.name) === normalize(ref)) ?? rows.find((g) => normalize(g.name).includes(normalize(ref))));
    if (!row) {
      throw new DomainError("NOT_FOUND", `There is no savings goal "${ref}".`, { goals: rows.map((g) => `#${g.number} ${g.name}`) });
    }
    return row;
  }

  async function savedByGoal(tx: DbOrTx, goalIds: string[]): Promise<Map<string, number>> {
    if (goalIds.length === 0) return new Map();
    const rows = await tx
      .select({ goalId: savingsMovements.goalId, total: sql<string>`sum(${savingsMovements.amount})` })
      .from(savingsMovements)
      .where(inArray(savingsMovements.goalId, goalIds))
      .groupBy(savingsMovements.goalId);
    return new Map(rows.map((r) => [r.goalId, toNumber(r.total)]));
  }

  function goalView(row: typeof savingsGoals.$inferSelect, saved: number, todayDate: string): SavingsGoalView {
    const target = toNumber(row.target);
    const remaining = round(Math.max(0, target - saved), 2);
    return {
      number: row.number,
      name: row.name,
      target,
      saved: round(saved, 2),
      remaining,
      percent: Math.min(100, Math.round((saved / target) * 100)),
      deadline: row.deadline,
      perMonthToReachIt: row.deadline && remaining > 0 && row.deadline >= todayDate ? round(remaining / monthsBetween(todayDate, row.deadline), 2) : null,
      status: row.status as SavingsGoalView["status"],
    };
  }

  /** Marca la meta como cumplida (o la reabre) según lo ahorrado. */
  async function syncGoalStatus(tx: Tx, row: typeof savingsGoals.$inferSelect): Promise<SavingsGoalView> {
    const { date } = await today(tx);
    const saved = (await savedByGoal(tx, [row.id])).get(row.id) ?? 0;
    const reached = saved >= toNumber(row.target);
    let current = row;
    if (row.status !== "cancelled" && (reached ? "reached" : "active") !== row.status) {
      [current] = (await tx
        .update(savingsGoals)
        .set({ status: reached ? "reached" : "active", closedAt: reached ? new Date() : null })
        .where(eq(savingsGoals.id, row.id))
        .returning()) as [typeof row];
    }
    return goalView(current, saved, date);
  }

  async function drawView(tx: DbOrTx, row: typeof ownerDraws.$inferSelect): Promise<DrawView> {
    const goal = row.goalId ? (await tx.select().from(savingsGoals).where(eq(savingsGoals.id, row.goalId)))[0] : undefined;
    return {
      number: row.number,
      amount: toNumber(row.amount),
      occurredOn: row.occurredOn,
      description: row.description,
      paymentMethod: row.paymentMethod,
      goal: goal ? { number: goal.number, name: goal.name } : null,
      status: row.status as DrawView["status"],
    };
  }

  async function recordOwnerDraw(
    input: { amount: number; occurredOn?: string | null; description?: string | null; paymentMethod?: string | null; goal?: string | number | null },
    outerTx?: Tx,
  ): Promise<{ draw: DrawView; goal: SavingsGoalView | null }> {
    const amount = positiveMoney(input.amount, "Amount");
    return inTx(db, outerTx, async (tx) => {
      const { config, date } = await today(tx);
      const occurredOn = input.occurredOn ?? date;
      if (!isDate(occurredOn)) throw new DomainError("VALIDATION", "occurredOn must be YYYY-MM-DD.");
      const paymentMethod = input.paymentMethod ? matchListValue(input.paymentMethod, config.paymentMethods, "payment method") : null;
      const goal = input.goal != null && input.goal !== "" ? await goalRow(tx, input.goal) : null;
      const [row] = await tx
        .insert(ownerDraws)
        .values({ amount: money(amount), occurredOn, description: input.description?.trim() || null, paymentMethod, goalId: goal?.id ?? null })
        .returning();
      let goalAfter: SavingsGoalView | null = null;
      if (goal) {
        await tx.insert(savingsMovements).values({ goalId: goal.id, amount: money(amount), occurredOn, note: input.description ?? null, drawId: row!.id });
        goalAfter = await syncGoalStatus(tx, goal);
      }
      await bus.publish(tx, "draw.recorded", { drawId: row!.id, amount, description: row!.description, goal: goal?.name ?? null });
      return { draw: await drawView(tx, row!), goal: goalAfter };
    });
  }

  async function voidOwnerDraw(ref: { number?: number; last?: boolean }, reason: string | null, outerTx?: Tx): Promise<DrawView> {
    return inTx(db, outerTx, async (tx) => {
      await today(tx);
      const q = tx.select().from(ownerDraws);
      const [row] =
        ref.number !== undefined
          ? await q.where(eq(ownerDraws.number, ref.number)).for("update")
          : await q.where(eq(ownerDraws.status, "active")).orderBy(desc(ownerDraws.createdAt)).limit(1).for("update");
      if (!row) throw new DomainError("NOT_FOUND", "Owner withdrawal not found.", { ref });
      if (row.status === "voided") throw new DomainError("ALREADY_VOIDED", `Withdrawal #${row.number} was already voided.`);
      const [updated] = await tx
        .update(ownerDraws)
        .set({ status: "voided", voidReason: reason, voidedAt: new Date() })
        .where(eq(ownerDraws.id, row.id))
        .returning();
      if (row.goalId) {
        await tx.delete(savingsMovements).where(eq(savingsMovements.drawId, row.id));
        const [goal] = await tx.select().from(savingsGoals).where(eq(savingsGoals.id, row.goalId));
        if (goal) await syncGoalStatus(tx, goal);
      }
      await bus.publish(tx, "draw.voided", { drawId: row.id, amount: toNumber(row.amount), reason });
      return drawView(tx, updated!);
    });
  }

  async function listOwnerDraws(range: { from?: string; to?: string } = {}, tx: DbOrTx = db): Promise<DrawView[]> {
    const { date } = await today(tx);
    const from = range.from ?? `${date.slice(0, 7)}-01`;
    const to = range.to ?? date;
    const rows = await tx
      .select()
      .from(ownerDraws)
      .where(and(eq(ownerDraws.status, "active"), sql`${ownerDraws.occurredOn} between ${from}::date and ${to}::date`))
      .orderBy(desc(ownerDraws.occurredOn), desc(ownerDraws.createdAt));
    return Promise.all(rows.map((r) => drawView(tx, r)));
  }

  async function ownerDrawsTotal(from: string, to: string, tx: DbOrTx = db): Promise<number> {
    const [row] = await tx
      .select({ total: sql<string>`coalesce(sum(${ownerDraws.amount}), 0)` })
      .from(ownerDraws)
      .where(and(eq(ownerDraws.status, "active"), sql`${ownerDraws.occurredOn} between ${from}::date and ${to}::date`));
    return toNumber(row?.total);
  }

  async function createSavingsGoal(input: { name: string; target: number; deadline?: string | null }, outerTx?: Tx): Promise<SavingsGoalView> {
    const name = input.name.trim();
    if (!name) throw new DomainError("VALIDATION", "A savings goal needs a name.");
    const target = positiveMoney(input.target, "Target");
    return inTx(db, outerTx, async (tx) => {
      const { date } = await today(tx);
      if (input.deadline && (!isDate(input.deadline) || input.deadline < date)) {
        throw new DomainError("VALIDATION", "deadline must be a future date (YYYY-MM-DD).");
      }
      const active = await tx.select().from(savingsGoals).where(inArray(savingsGoals.status, ["active", "reached"]));
      if (active.some((g) => normalize(g.name) === normalize(name))) throw new DomainError("DUPLICATE", `There is already a goal called "${name}".`);
      const [row] = await tx.insert(savingsGoals).values({ name, target: money(target), deadline: input.deadline ?? null }).returning();
      return goalView(row!, 0, date);
    });
  }

  /** Aporta a una meta (monto positivo) o saca de ella (negativo). */
  async function moveSavings(
    input: { goal: string | number; amount: number; note?: string | null; occurredOn?: string | null },
    outerTx?: Tx,
  ): Promise<SavingsGoalView> {
    const amount = round(input.amount, 2);
    if (!Number.isFinite(amount) || amount === 0) throw new DomainError("VALIDATION", "Amount must be a non-zero number.");
    return inTx(db, outerTx, async (tx) => {
      const { date } = await today(tx);
      const goal = await goalRow(tx, input.goal);
      const saved = (await savedByGoal(tx, [goal.id])).get(goal.id) ?? 0;
      if (saved + amount < 0) throw new DomainError("VALIDATION", `Only ${money(saved)} is saved in "${goal.name}".`, { saved });
      await tx.insert(savingsMovements).values({ goalId: goal.id, amount: money(amount), occurredOn: input.occurredOn ?? date, note: input.note ?? null });
      return syncGoalStatus(tx, goal);
    });
  }

  async function updateSavingsGoal(
    ref: string | number,
    changes: { name?: string; target?: number; deadline?: string | null; cancel?: boolean },
    outerTx?: Tx,
  ): Promise<SavingsGoalView> {
    return inTx(db, outerTx, async (tx) => {
      const { date } = await today(tx);
      const goal = await goalRow(tx, ref);
      const patch: Partial<typeof savingsGoals.$inferInsert> = {};
      if (changes.name?.trim()) patch.name = changes.name.trim();
      if (changes.target !== undefined) patch.target = money(positiveMoney(changes.target, "Target"));
      if (changes.deadline !== undefined) {
        if (changes.deadline && !isDate(changes.deadline)) throw new DomainError("VALIDATION", "deadline must be YYYY-MM-DD.");
        patch.deadline = changes.deadline;
      }
      if (changes.cancel) Object.assign(patch, { status: "cancelled", closedAt: new Date() });
      const [row] = await tx.update(savingsGoals).set(patch).where(eq(savingsGoals.id, goal.id)).returning();
      if (changes.cancel) return goalView(row!, (await savedByGoal(tx, [row!.id])).get(row!.id) ?? 0, date);
      return syncGoalStatus(tx, row!);
    });
  }

  async function listSavingsGoals(options: { includeClosed?: boolean } = {}, tx: DbOrTx = db): Promise<SavingsGoalView[]> {
    const { date } = await today(tx);
    const rows = await tx
      .select()
      .from(savingsGoals)
      .where(options.includeClosed ? undefined : inArray(savingsGoals.status, ["active", "reached"]))
      .orderBy(asc(savingsGoals.number));
    const saved = await savedByGoal(tx, rows.map((r) => r.id));
    return rows.map((r) => goalView(r, saved.get(r.id) ?? 0, date));
  }

  /**
   * La foto de la plata del dueño en el mes: cuánto ganó el negocio, cuánto sacó, cuánto puede sacar
   * sin quedarse corto para los gastos fijos que faltan, y cómo van sus metas.
   */
  async function ownerMoney(tx: DbOrTx = db) {
    const { config, date } = await today(tx);
    const from = `${date.slice(0, 7)}-01`;
    const monthEnd = lastDayOfMonth(date);
    const prevTo = addDays(from, -1);
    const prevFrom = `${prevTo.slice(0, 7)}-01`;
    const [monthProfit, draws, fixedLeft, prevProfit, prevDraws, goals, recent] = await Promise.all([
      profit(from, date, tx),
      ownerDrawsTotal(from, date, tx),
      fixedExpensesUntil(monthEnd, tx),
      profit(prevFrom, prevTo, tx),
      ownerDrawsTotal(prevFrom, prevTo, tx),
      listSavingsGoals({}, tx),
      listOwnerDraws({ from, to: date }, tx),
    ]);
    return {
      currency: config.currency,
      month: { from, to: date },
      profitSoFar: monthProfit,
      withdrawn: draws,
      leftInBusiness: round(monthProfit - draws, 2),
      fixedExpensesStillDue: fixedLeft,
      /** Lo que se puede sacar sin dejar el mes en rojo: ganancia - retiros - fijos que faltan. */
      safeToWithdraw: round(Math.max(0, monthProfit - draws - fixedLeft), 2),
      /** Cuánto se pasó: lo retirado más los fijos que faltan, por encima de la ganancia (0 si no se pasó). */
      overBy: round(Math.max(0, draws + fixedLeft - monthProfit), 2),
      withdrawnShareOfProfit: monthProfit > 0 ? Math.round((draws / monthProfit) * 100) : null,
      lastMonth: { profit: prevProfit, withdrawn: prevDraws },
      draws: recent.slice(0, 10),
      goals,
    };
  }

  return {
    recordOwnerDraw,
    voidOwnerDraw,
    listOwnerDraws,
    ownerDrawsTotal,
    createSavingsGoal,
    moveSavings,
    updateSavingsGoal,
    listSavingsGoals,
    ownerMoney,
  };
}
