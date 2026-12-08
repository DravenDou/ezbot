import { and, asc, desc, eq, sql } from "drizzle-orm";
import { inTx, type Db, type DbOrTx, type Tx } from "../../shared/db.ts";
import { DomainError } from "../../shared/errors.ts";
import type { EventBus } from "../../shared/events.ts";
import { money, nonNegativeMoney, positiveQty, qty, round, toNumber } from "../../shared/numbers.ts";
import { localDateParts } from "../../shared/text.ts";
import { matchListValue } from "../../shared/lists.ts";
import type { InventoryModule, LowStockItem } from "../inventory/index.ts";
import type { SetupModule } from "../setup/index.ts";
import { saleLines, sales } from "./schema.ts";

export type SaleLineInput = { variantId: string; quantity: number; unitPrice?: number | null };

export type SaleView = {
  id: string;
  number: number;
  paymentMethod: string | null;
  total: number;
  status: "completed" | "voided";
  note: string | null;
  voidReason: string | null;
  createdAt: Date;
  lines: {
    variantId: string;
    productId: string;
    productName: string;
    variantLabel: string;
    unit: string;
    quantity: number;
    unitPrice: number;
    lineTotal: number;
  }[];
};

type Deps = { db: Db; bus: EventBus; setup: SetupModule; inventory: InventoryModule };

export function createSalesModule({ db, bus, setup, inventory }: Deps) {
  /**
   * Registra una venta con varias líneas. Si alguna línea no tiene stock suficiente,
   * NO se registra nada (política del negocio: la venta se bloquea).
   */
  async function createSale(
    input: { lines: SaleLineInput[]; paymentMethod?: string | null; note?: string | null },
    outerTx?: Tx,
  ): Promise<{ sale: SaleView; lowStock: LowStockItem[] }> {
    if (input.lines.length === 0) throw new DomainError("VALIDATION", "A sale needs at least one line.");
    return inTx(db, outerTx, async (tx) => {
      const config = await setup.requireModule("sales", tx);
      const paymentMethod = input.paymentMethod ? matchListValue(input.paymentMethod, config.paymentMethods, "payment method") : null;

      // Precios: el indicado o el del producto. Sin precio no se puede vender.
      const priced: (SaleLineInput & { unitPrice: number })[] = [];
      const missing: string[] = [];
      for (const line of input.lines) {
        // Cantidad y precio ya redondeados (3 y 2 decimales): lo validado es lo que se guarda.
        const quantity = positiveQty(line.quantity, "Quantities");
        const { product, variant } = await inventory.getVariant(line.variantId, tx);
        const unitPrice = line.unitPrice ?? variant.price;
        if (unitPrice === null || unitPrice === undefined) missing.push(`${product.name} (${variant.label})`);
        else priced.push({ ...line, quantity, unitPrice: nonNegativeMoney(unitPrice, "Prices") });
      }
      if (missing.length > 0) {
        throw new DomainError("VALIDATION", "Some products have no price. Ask the user for the price or set it on the product.", { missing });
      }

      // El total es la suma de los totales de línea ya redondeados: cabecera y líneas siempre cuadran.
      const total = round(priced.reduce((acc, l) => acc + round(l.quantity * l.unitPrice, 2), 0), 2);
      const [sale] = await tx.insert(sales).values({ paymentMethod, total: money(total), note: input.note ?? null }).returning();
      const { lines, lowStock } = await inventory.internal.removeStock(
        tx,
        priced.map((l) => ({ variantId: l.variantId, quantity: l.quantity })),
        { type: "sale", id: sale!.id },
      );

      let position = 0;
      for (const [i, line] of lines.entries()) {
        const unitPrice = priced[i]!.unitPrice;
        await tx.insert(saleLines).values({
          saleId: sale!.id,
          variantId: line.variantId,
          productId: line.productId,
          productName: line.productName,
          variantLabel: line.variantLabel,
          unit: line.unit,
          quantity: qty(line.quantity),
          unitPrice: money(unitPrice),
          lineTotal: money(round(line.quantity * unitPrice, 2)),
          position: position++,
        });
      }

      const view = await getSale(sale!.id, tx);
      await bus.publish(tx, "sale.created", {
        saleId: view.id,
        number: view.number,
        total: view.total,
        paymentMethod: view.paymentMethod,
        lines: view.lines.map((l) => ({
          variantId: l.variantId,
          productName: l.productName,
          variantLabel: l.variantLabel,
          quantity: l.quantity,
          unitPrice: l.unitPrice,
        })),
      });
      return { sale: view, lowStock };
    });
  }

  /** Anula una venta: devuelve el stock y (por evento) anula el ingreso en finanzas. */
  async function voidSale(saleRef: { id?: string; number?: number; last?: boolean }, reason: string | null, outerTx?: Tx): Promise<SaleView> {
    return inTx(db, outerTx, async (tx) => {
      await setup.requireModule("sales", tx);
      const target = await findSaleRow(tx, saleRef);
      if (target.status === "voided") throw new DomainError("ALREADY_VOIDED", `Sale #${target.number} was already voided.`);
      await inventory.internal.reverseRef(tx, { type: "sale", id: target.id }, reason);
      await tx.update(sales).set({ status: "voided", voidReason: reason, voidedAt: new Date() }).where(eq(sales.id, target.id));
      await bus.publish(tx, "sale.voided", { saleId: target.id, number: target.number, total: toNumber(target.total), reason });
      return getSale(target.id, tx);
    });
  }

  async function findSaleRow(tx: Tx, ref: { id?: string; number?: number; last?: boolean }) {
    const query = tx.select().from(sales);
    const [row] = ref.id
      ? await query.where(eq(sales.id, ref.id)).for("update")
      : ref.number !== undefined
        ? await query.where(eq(sales.number, ref.number)).for("update")
        : await query.where(eq(sales.status, "completed")).orderBy(desc(sales.createdAt)).limit(1).for("update");
    if (!row) throw new DomainError("NOT_FOUND", "Sale not found.", { ref });
    return row;
  }

  async function getSale(id: string, tx: DbOrTx = db): Promise<SaleView> {
    const [s] = await tx.select().from(sales).where(eq(sales.id, id));
    if (!s) throw new DomainError("NOT_FOUND", "Sale not found.", { id });
    const lines = await tx.select().from(saleLines).where(eq(saleLines.saleId, id)).orderBy(asc(saleLines.position));
    return {
      id: s.id,
      number: s.number,
      paymentMethod: s.paymentMethod,
      total: toNumber(s.total),
      status: s.status as SaleView["status"],
      note: s.note,
      voidReason: s.voidReason,
      createdAt: s.createdAt,
      lines: lines.map((l) => ({
        variantId: l.variantId,
        productId: l.productId,
        productName: l.productName,
        variantLabel: l.variantLabel,
        unit: l.unit,
        quantity: toNumber(l.quantity),
        unitPrice: toNumber(l.unitPrice),
        lineTotal: toNumber(l.lineTotal),
      })),
    };
  }

  async function listSales(options: { limit?: number } = {}, tx: DbOrTx = db): Promise<SaleView[]> {
    const rows = await tx.select({ id: sales.id }).from(sales).orderBy(desc(sales.createdAt)).limit(options.limit ?? 20);
    return Promise.all(rows.map((r) => getSale(r.id, tx)));
  }

  /**
   * Reporte de ventas entre dos fechas locales (inclusive) en la zona horaria del negocio.
   * Sin fechas: hoy.
   */
  async function report(range: { from?: string; to?: string } = {}, tx: DbOrTx = db) {
    const config = await setup.requireBusiness(tx);
    const today = localDateParts(new Date(), config.timezone).date;
    const from = range.from ?? today;
    const to = range.to ?? from;
    const localDay = sql`(${sales.createdAt} at time zone ${config.timezone})::date`;
    const inRange = and(eq(sales.status, "completed"), sql`${localDay} between ${from}::date and ${to}::date`);

    const [totals] = await tx
      .select({ count: sql<number>`count(*)::int`, total: sql<string>`coalesce(sum(${sales.total}), 0)` })
      .from(sales)
      .where(inRange);
    const byPayment = await tx
      .select({ method: sales.paymentMethod, count: sql<number>`count(*)::int`, total: sql<string>`sum(${sales.total})` })
      .from(sales)
      .where(inRange)
      .groupBy(sales.paymentMethod);
    // Se agrupa y ordena por la posición de la columna (1): si se repitiera la expresión, la zona horaria
    // viajaría como otro parámetro ($n) y Postgres no la reconocería como la misma (42803).
    const byDay = await tx
      .select({ day: sql<string>`${localDay}::text`, count: sql<number>`count(*)::int`, total: sql<string>`sum(${sales.total})` })
      .from(sales)
      .where(inRange)
      .groupBy(sql`1`)
      .orderBy(sql`1`);
    const topProducts = await tx
      .select({
        productId: saleLines.productId,
        productName: saleLines.productName,
        quantity: sql<string>`sum(${saleLines.quantity})`,
        total: sql<string>`sum(${saleLines.lineTotal})`,
      })
      .from(saleLines)
      .innerJoin(sales, eq(sales.id, saleLines.saleId))
      .where(inRange)
      .groupBy(saleLines.productId, saleLines.productName)
      .orderBy(desc(sql`sum(${saleLines.lineTotal})`))
      .limit(5);

    const count = totals?.count ?? 0;
    const total = toNumber(totals?.total);
    return {
      from,
      to,
      currency: config.currency,
      count,
      total,
      averageTicket: count > 0 ? round(total / count, 2) : 0,
      byPaymentMethod: byPayment.map((r) => ({ method: r.method, count: r.count, total: toNumber(r.total) })),
      byDay: byDay.map((r) => ({ day: r.day, count: r.count, total: toNumber(r.total) })),
      topProducts: topProducts.map((r) => ({ productId: r.productId, productName: r.productName, quantity: toNumber(r.quantity), total: toNumber(r.total) })),
    };
  }

  return { createSale, voidSale, getSale, listSales, report };
}

export type SalesModule = ReturnType<typeof createSalesModule>;
