import { sql, type SQL } from "drizzle-orm";
import type { Db, DbOrTx } from "../../shared/db.ts";
import { round, toNumber } from "../../shared/numbers.ts";
import { localDateParts } from "../../shared/text.ts";
import { moneyFormat } from "../../money.ts";
import { buildXlsx } from "../../shared/xlsx.ts";
import type { SetupModule } from "../setup/index.ts";
import { exportSheets, type ExportReport } from "./export.ts";

type Deps = { db: Db; setup: SetupModule };

/** Etiqueta de las variantes únicas: no se muestra junto al nombre del producto. */
const SINGLE_LABELS = new Set(["Única", "Default"]);

export function displayName(productName: string, variantLabel: string): string {
  return SINGLE_LABELS.has(variantLabel) || !variantLabel ? productName : `${productName} ${variantLabel}`;
}

/** Suma días a una fecha local YYYY-MM-DD (sin zonas horarias: aritmética de calendario). */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

/** 0 = lunes … 6 = domingo. */
export function weekdayOf(date: string): number {
  return (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
}

export type StockForecastItem = {
  variantId: string;
  name: string;
  unit: string;
  stock: number;
  minStock: number | null;
  soldPerDay: number;
  daysLeft: number | null;
  belowMin: boolean;
};

export type CostChange = {
  variantId: string;
  name: string;
  previousCost: number;
  newCost: number;
  changePct: number;
  price: number | null;
  /** Precio que mantiene el margen porcentual anterior con el costo nuevo. */
  suggestedPrice: number | null;
  supplier: string | null;
};

export type QuickSaleProduct = { variantId: string; name: string; price: number; stock: number; unit: string };

export type RestockLine = StockForecastItem & {
  /** Cuánto pedir para cubrir `coverDays` días al ritmo de venta (y al menos el doble del mínimo). */
  order: number;
  /** Costo de la última compra (o el costo cargado en la variante). */
  unitCost: number | null;
  estimatedCost: number | null;
};

export type SupplierOrder = { supplier: string | null; lines: RestockLine[]; estimatedTotal: number | null };

/** Cantidad a pedir: cubrir `coverDays` días de venta, o el doble del mínimo, lo que sea mayor. */
export function orderQuantity(item: Pick<StockForecastItem, "stock" | "minStock" | "soldPerDay">, coverDays: number): number {
  const target = Math.max(item.soldPerDay * coverDays, (item.minStock ?? 0) * 2, 1);
  return Math.max(Math.ceil(target - item.stock), 1);
}

/**
 * Lecturas para gráficos, panel en vivo, caja rápida y briefing. Solo lee: nunca cambia datos.
 * Todo se agrupa en la zona horaria del negocio.
 */
export function createInsightsModule({ db, setup }: Deps) {
  async function rows<T>(query: SQL, tx: DbOrTx): Promise<T[]> {
    const result = await tx.execute(query);
    return result.rows as T[];
  }

  async function context(tx: DbOrTx) {
    const config = await setup.requireBusiness(tx);
    const today = localDateParts(new Date(), config.timezone).date;
    return { config, tz: config.timezone, today };
  }

  /** Ventas por día entre dos fechas (inclusive), con ceros en los días sin ventas. */
  async function dailySales(range: { from: string; to: string }, tx: DbOrTx = db) {
    const { tz } = await context(tx);
    const data = await rows<{ day: string; total: string; count: number }>(
      sql`select ((created_at at time zone ${tz})::date)::text as day, sum(total) as total, count(*)::int as count
          from sales.sales
          where status = 'completed' and (created_at at time zone ${tz})::date between ${range.from}::date and ${range.to}::date
          group by 1 order by 1`,
      tx,
    );
    const byDay = new Map(data.map((r) => [r.day, r]));
    return daysBetween(range.from, range.to).map((day) => ({
      day,
      total: toNumber(byDay.get(day)?.total),
      count: byDay.get(day)?.count ?? 0,
    }));
  }

  /** Total vendido en cada hora (0-23) de un día local. */
  async function hourlySales(date?: string, tx: DbOrTx = db): Promise<number[]> {
    const { tz, today } = await context(tx);
    const day = date ?? today;
    const data = await rows<{ hour: number; total: string }>(
      sql`select extract(hour from created_at at time zone ${tz})::int as hour, sum(total) as total
          from sales.sales
          where status = 'completed' and (created_at at time zone ${tz})::date = ${day}::date
          group by 1`,
      tx,
    );
    const hours = Array.from({ length: 24 }, () => 0);
    for (const r of data) hours[r.hour] = round(toNumber(r.total), 2);
    return hours;
  }

  /** Ventas por día de la semana (0 = lunes) y hora en los últimos `days` días. */
  async function salesHeatmap(days = 28, tx: DbOrTx = db): Promise<number[][]> {
    const { tz, today } = await context(tx);
    const from = addDays(today, -(days - 1));
    const data = await rows<{ dow: number; hour: number; total: string }>(
      sql`select (extract(isodow from created_at at time zone ${tz})::int - 1) as dow,
                 extract(hour from created_at at time zone ${tz})::int as hour, sum(total) as total
          from sales.sales
          where status = 'completed' and (created_at at time zone ${tz})::date between ${from}::date and ${today}::date
          group by 1, 2`,
      tx,
    );
    const grid = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0));
    for (const r of data) grid[r.dow]![r.hour] = round(toNumber(r.total), 2);
    return grid;
  }

  /**
   * Ganancia bruta estimada: precio de venta menos el costo actual de cada variante.
   * `coverage` es la parte de las ventas con costo conocido (0-1).
   */
  async function grossProfit(range: { from: string; to: string }, tx: DbOrTx = db) {
    const { tz } = await context(tx);
    const [r] = await rows<{ revenue: string; costed_revenue: string; cost: string }>(
      sql`select coalesce(sum(l.line_total), 0) as revenue,
                 coalesce(sum(l.line_total) filter (where v.cost is not null), 0) as costed_revenue,
                 coalesce(sum(l.quantity * v.cost) filter (where v.cost is not null), 0) as cost
          from sales.sale_lines l
          join sales.sales s on s.id = l.sale_id
          left join inventory.variants v on v.id = l.variant_id
          where s.status = 'completed' and (s.created_at at time zone ${tz})::date between ${range.from}::date and ${range.to}::date`,
      tx,
    );
    const revenue = toNumber(r?.revenue);
    const costedRevenue = toNumber(r?.costed_revenue);
    const cost = toNumber(r?.cost);
    return {
      revenue,
      profit: round(costedRevenue - cost, 2),
      margin: costedRevenue > 0 ? round((costedRevenue - cost) / costedRevenue, 4) : null,
      coverage: revenue > 0 ? round(costedRevenue / revenue, 4) : 0,
    };
  }

  /** Productos más vendidos (por monto) en un rango. */
  async function topProducts(range: { from: string; to: string; limit?: number }, tx: DbOrTx = db) {
    const { tz } = await context(tx);
    const data = await rows<{ name: string; quantity: string; total: string }>(
      sql`select l.product_name as name, sum(l.quantity) as quantity, sum(l.line_total) as total
          from sales.sale_lines l join sales.sales s on s.id = l.sale_id
          where s.status = 'completed' and (s.created_at at time zone ${tz})::date between ${range.from}::date and ${range.to}::date
          group by l.product_id, l.product_name order by sum(l.line_total) desc limit ${range.limit ?? 6}`,
      tx,
    );
    return data.map((r) => ({ name: r.name, quantity: toNumber(r.quantity), total: toNumber(r.total) }));
  }

  /** Ventas por medio de pago en un rango. */
  async function paymentMix(range: { from: string; to: string }, tx: DbOrTx = db) {
    const { tz } = await context(tx);
    const data = await rows<{ method: string | null; total: string; count: number }>(
      sql`select payment_method as method, sum(total) as total, count(*)::int as count from sales.sales
          where status = 'completed' and (created_at at time zone ${tz})::date between ${range.from}::date and ${range.to}::date
          group by 1 order by 2 desc`,
      tx,
    );
    return data.map((r) => ({ method: r.method, total: toNumber(r.total), count: r.count }));
  }

  /** Promedio vendido en el mismo día de la semana durante las `weeks` semanas anteriores. */
  async function sameWeekdayAverage(date: string, weeks = 4, tx: DbOrTx = db): Promise<number> {
    const days = Array.from({ length: weeks }, (_, i) => addDays(date, -7 * (i + 1)));
    const series = await dailySales({ from: days[days.length - 1]!, to: days[0]! }, tx);
    const totals = series.filter((d) => days.includes(d.day)).map((d) => d.total);
    return totals.length ? round(totals.reduce((a, b) => a + b, 0) / totals.length, 2) : 0;
  }

  /**
   * Ritmo de venta de cada variante con stock en los últimos `days` días y en cuántos días se acaba.
   * Devuelve las que se acaban dentro de `horizon` días o ya están bajo el mínimo, primero las más urgentes.
   */
  async function stockForecast(options: { days?: number; horizon?: number } = {}, tx: DbOrTx = db): Promise<StockForecastItem[]> {
    const { tz, today } = await context(tx);
    const days = options.days ?? 14;
    const horizon = options.horizon ?? 7;
    const from = addDays(today, -(days - 1));
    const data = await rows<{ variant_id: string; product: string; label: string; unit: string; stock: string; min_stock: string | null; sold: string }>(
      sql`select v.id as variant_id, p.name as product, v.label, p.unit, v.stock,
                 coalesce(v.min_stock, c.default_min_stock) as min_stock,
                 coalesce((select sum(l.quantity) from sales.sale_lines l join sales.sales s on s.id = l.sale_id
                           where l.variant_id = v.id and s.status = 'completed'
                             and (s.created_at at time zone ${tz})::date between ${from}::date and ${today}::date), 0) as sold
          from inventory.variants v join inventory.products p on p.id = v.product_id
          left join setup.categories c on c.id = p.category_id
          where not p.archived`,
      tx,
    );
    return data
      .map((r) => {
        const stock = toNumber(r.stock);
        const minStock = r.min_stock === null ? null : toNumber(r.min_stock);
        const soldPerDay = round(toNumber(r.sold) / days, 3);
        return {
          variantId: r.variant_id,
          name: displayName(r.product, r.label),
          unit: r.unit,
          stock,
          minStock,
          soldPerDay,
          daysLeft: soldPerDay > 0 ? round(stock / soldPerDay, 1) : null,
          belowMin: stock <= (minStock ?? 0),
        };
      })
      .filter((i) => i.belowMin || (i.daysLeft !== null && i.daysLeft <= horizon))
      .sort((a, b) => (a.daysLeft ?? (a.belowMin ? 0 : 9999)) - (b.daysLeft ?? (b.belowMin ? 0 : 9999)));
  }

  /** Variantes con stock que no se vendieron en `days` días, con su valor al costo. */
  async function deadStock(days = 30, tx: DbOrTx = db) {
    const { tz, today } = await context(tx);
    const from = addDays(today, -(days - 1));
    const data = await rows<{ variant_id: string; product: string; label: string; unit: string; stock: string; cost: string | null }>(
      sql`select v.id as variant_id, p.name as product, v.label, p.unit, v.stock, v.cost
          from inventory.variants v join inventory.products p on p.id = v.product_id
          where not p.archived and v.stock > 0 and v.created_at < now() - make_interval(days => ${days})
            and not exists (select 1 from sales.sale_lines l join sales.sales s on s.id = l.sale_id
                            where l.variant_id = v.id and s.status = 'completed'
                              and (s.created_at at time zone ${tz})::date between ${from}::date and ${today}::date)
          order by v.stock * coalesce(v.cost, 0) desc`,
      tx,
    );
    return data.map((r) => ({
      variantId: r.variant_id,
      name: displayName(r.product, r.label),
      unit: r.unit,
      stock: toNumber(r.stock),
      value: r.cost === null ? null : round(toNumber(r.stock) * toNumber(r.cost), 2),
    }));
  }

  /**
   * Costos que cambiaron en las compras de los últimos `days` días frente a la compra anterior de la misma
   * variante (al menos `minPct`, 5% por defecto). Sugiere el precio que conserva el margen de antes.
   */
  async function costChanges(options: { days?: number; minPct?: number } = {}, tx: DbOrTx = db): Promise<CostChange[]> {
    const { today } = await context(tx);
    const from = addDays(today, -((options.days ?? 14) - 1));
    const minPct = options.minPct ?? 0.05;
    const data = await rows<{ variant_id: string; product: string; label: string; new_cost: string; prev_cost: string; price: string | null; supplier: string | null }>(
      sql`with recent as (
            select distinct on (l.variant_id) l.variant_id, l.unit_cost, p.occurred_on, p.created_at, p.supplier
            from inventory.purchase_lines l join inventory.purchases p on p.id = l.purchase_id
            where p.status = 'active' and p.occurred_on >= ${from}::date
            order by l.variant_id, p.occurred_on desc, p.created_at desc
          )
          select r.variant_id, pr.name as product, v.label, r.unit_cost as new_cost, v.price, r.supplier,
                 (select l2.unit_cost from inventory.purchase_lines l2 join inventory.purchases p2 on p2.id = l2.purchase_id
                  where l2.variant_id = r.variant_id and p2.status = 'active'
                    and (p2.occurred_on, p2.created_at) < (r.occurred_on, r.created_at)
                  order by p2.occurred_on desc, p2.created_at desc limit 1) as prev_cost
          from recent r join inventory.variants v on v.id = r.variant_id join inventory.products pr on pr.id = v.product_id`,
      tx,
    );
    return data
      .filter((r) => r.prev_cost !== null && toNumber(r.prev_cost) > 0)
      .map((r) => {
        const previousCost = toNumber(r.prev_cost);
        const newCost = toNumber(r.new_cost);
        const price = r.price === null ? null : toNumber(r.price);
        const changePct = round((newCost - previousCost) / previousCost, 4);
        const marginRatio = price !== null && price > 0 ? price / previousCost : null;
        return {
          variantId: r.variant_id,
          name: displayName(r.product, r.label),
          previousCost,
          newCost,
          changePct,
          price,
          suggestedPrice: marginRatio !== null && changePct > 0 ? round(newCost * marginRatio, 2) : null,
          supplier: r.supplier,
        };
      })
      .filter((c) => Math.abs(c.changePct) >= minPct)
      .sort((a, b) => b.changePct - a.changePct);
  }

  /**
   * Qué pedir y a quién. Toma lo que se acaba en `horizon` días o está bajo el mínimo, calcula cuánto pedir
   * y lo agrupa por proveedor: el de la última compra de cada variante o, si nunca se compró, el campo
   * "proveedor"/"supplier" del producto. Lo que no tiene proveedor va en un grupo aparte, al final.
   */
  async function restockPlan(options: { horizon?: number; coverDays?: number } = {}, tx: DbOrTx = db): Promise<{ coverDays: number; orders: SupplierOrder[] }> {
    const coverDays = options.coverDays ?? 14;
    const forecast = await stockForecast({ horizon: options.horizon ?? 10 }, tx);
    if (forecast.length === 0) return { coverDays, orders: [] };
    const ids = sql.join(
      forecast.map((f) => sql`${f.variantId}::uuid`),
      sql`, `,
    );
    const sources = await rows<{ variant_id: string; supplier: string | null; unit_cost: string | null; product_supplier: string | null; cost: string | null }>(
      sql`select v.id as variant_id, v.cost, last.supplier, last.unit_cost,
                 nullif(trim(coalesce(pr.attributes->>'proveedor', pr.attributes->>'supplier', '')), '') as product_supplier
          from inventory.variants v join inventory.products pr on pr.id = v.product_id
          left join lateral (
            select p.supplier, l.unit_cost from inventory.purchase_lines l join inventory.purchases p on p.id = l.purchase_id
            where l.variant_id = v.id and p.status = 'active'
            order by (p.supplier is null), p.occurred_on desc, p.created_at desc limit 1
          ) last on true
          where v.id in (${ids})`,
      tx,
    );
    const byVariant = new Map(sources.map((r) => [r.variant_id, r]));
    const groups = new Map<string, SupplierOrder>();
    for (const item of forecast) {
      const source = byVariant.get(item.variantId);
      const supplier = source?.supplier?.trim() || source?.product_supplier || null;
      const unitCost = source?.unit_cost != null ? toNumber(source.unit_cost) : source?.cost != null ? toNumber(source.cost) : null;
      const order = orderQuantity(item, coverDays);
      const key = supplier?.toLowerCase() ?? "";
      const group = groups.get(key) ?? { supplier, lines: [], estimatedTotal: null };
      group.lines.push({ ...item, order, unitCost, estimatedCost: unitCost === null ? null : round(unitCost * order, 2) });
      groups.set(key, group);
    }
    const orders = [...groups.values()].map((g) => {
      const costs = g.lines.map((l) => l.estimatedCost);
      return { ...g, estimatedTotal: costs.some((c) => c !== null) ? round(costs.reduce<number>((a, c) => a + (c ?? 0), 0), 2) : null };
    });
    orders.sort((a, b) => (a.supplier === null ? 1 : 0) - (b.supplier === null ? 1 : 0) || (b.estimatedTotal ?? 0) - (a.estimatedTotal ?? 0));
    return { coverDays, orders };
  }

  /**
   * Libro de Excel con el inventario, las ventas, los ingresos y gastos o las compras (o todo, una hoja por cada uno).
   * Sin fechas: el mes en curso. El inventario es siempre el actual.
   */
  async function exportXlsx(report: ExportReport, range: { from?: string; to?: string } = {}, tx: DbOrTx = db) {
    const { config, tz, today } = await context(tx);
    const from = range.from ?? `${today.slice(0, 7)}-01`;
    const to = range.to ?? today;
    const sheets = await exportSheets({ setup, tx, tz, locale: config.locale }, report, { from, to });
    const es = config.locale !== "en";
    const names: Record<ExportReport, string> = {
      inventory: es ? "inventario" : "inventory",
      sales: es ? "ventas" : "sales",
      finance: es ? "ingresos-y-gastos" : "income-and-expenses",
      purchases: es ? "compras" : "purchases",
      all: es ? "reporte" : "report",
    };
    const period = report === "inventory" ? today : from === to ? from : `${from}_${to}`;
    const file = buildXlsx(sheets, { currency: moneyFormat(config).c, dateFormat: config.locale === "en" ? "mm/dd/yyyy" : "dd/mm/yyyy" });
    return {
      filename: `${names[report]}_${period}.xlsx`,
      file,
      from,
      to,
      sheets: sheets.map((s) => ({ name: s.name, rows: s.rows.length })),
    };
  }

  /** Productos para la caja rápida: los más vendidos en 30 días y, si faltan, los demás con precio y stock. */
  async function quickSaleProducts(limit = 12, tx: DbOrTx = db): Promise<QuickSaleProduct[]> {
    const { tz, today } = await context(tx);
    const from = addDays(today, -29);
    const data = await rows<{ variant_id: string; product: string; label: string; unit: string; stock: string; price: string }>(
      sql`select v.id as variant_id, p.name as product, v.label, p.unit, v.stock, v.price
          from inventory.variants v join inventory.products p on p.id = v.product_id
          left join lateral (
            select sum(l.quantity) as sold from sales.sale_lines l join sales.sales s on s.id = l.sale_id
            where l.variant_id = v.id and s.status = 'completed'
              and (s.created_at at time zone ${tz})::date between ${from}::date and ${today}::date
          ) x on true
          where not p.archived and v.price is not null and v.stock > 0
          order by coalesce(x.sold, 0) desc, p.name, v.label
          limit ${limit}`,
      tx,
    );
    return data.map((r) => ({
      variantId: r.variant_id,
      name: displayName(r.product, r.label),
      price: toNumber(r.price),
      stock: toNumber(r.stock),
      unit: r.unit,
    }));
  }

  return {
    dailySales,
    hourlySales,
    salesHeatmap,
    grossProfit,
    topProducts,
    paymentMix,
    sameWeekdayAverage,
    stockForecast,
    deadStock,
    costChanges,
    restockPlan,
    exportXlsx,
    quickSaleProducts,
  };
}

export type InsightsModule = ReturnType<typeof createInsightsModule>;
