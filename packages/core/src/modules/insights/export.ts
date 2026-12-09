import { sql } from "drizzle-orm";
import type { DbOrTx } from "../../shared/db.ts";
import { toNumber } from "../../shared/numbers.ts";
import type { XlsxSheet } from "../../shared/xlsx.ts";
import type { SetupModule } from "../setup/index.ts";

export type ExportReport = "inventory" | "sales" | "finance" | "purchases" | "all";

const SINGLE_LABELS = new Set(["Única", "Default"]);

/** Hojas de Excel con los datos del negocio, en su idioma. Fechas locales YYYY-MM-DD (inclusive). */
export async function exportSheets(
  deps: { setup: SetupModule; tx: DbOrTx; tz: string; locale: string },
  report: ExportReport,
  range: { from: string; to: string },
): Promise<XlsxSheet[]> {
  const { tx, tz } = deps;
  const es = deps.locale !== "en";
  const t = (a: string, b: string) => (es ? a : b);
  const rows = async <T>(query: ReturnType<typeof sql>) => (await tx.execute(query)).rows as T[];
  const variantOf = (label: string) => (SINGLE_LABELS.has(label) ? "" : label);
  const sheets: XlsxSheet[] = [];
  const want = (r: Exclude<ExportReport, "all">) => report === "all" || report === r;

  if (want("inventory")) {
    const categories = new Map((await deps.setup.listCategories("inventory", tx)).map((c) => [c.id, c.name]));
    const data = await rows<{ product: string; label: string; sku: string; category_id: string; unit: string; stock: string; min: string | null; cost: string | null; price: string | null }>(
      sql`select p.name as product, v.label, v.sku, p.category_id, p.unit, v.stock, coalesce(v.min_stock, c.default_min_stock) as min, v.cost, v.price
          from inventory.variants v join inventory.products p on p.id = v.product_id
          left join setup.categories c on c.id = p.category_id
          where not p.archived order by p.name, v.label`,
    );
    sheets.push({
      name: t("Inventario", "Inventory"),
      columns: [
        { header: t("Producto", "Product") },
        { header: t("Variante", "Variant") },
        { header: "SKU" },
        { header: t("Categoría", "Category") },
        { header: "Stock", type: "number" },
        { header: t("Unidad", "Unit") },
        { header: t("Mínimo", "Minimum"), type: "number" },
        { header: t("Costo", "Cost"), type: "money" },
        { header: t("Precio", "Price"), type: "money" },
        { header: t("Valor al costo", "Value at cost"), type: "money" },
        { header: t("Valor a precio", "Value at price"), type: "money" },
      ],
      rows: data.map((r) => {
        const stock = toNumber(r.stock);
        const cost = r.cost === null ? null : toNumber(r.cost);
        const price = r.price === null ? null : toNumber(r.price);
        return [
          r.product,
          variantOf(r.label),
          r.sku,
          categories.get(r.category_id) ?? "",
          stock,
          r.unit,
          r.min === null ? null : toNumber(r.min),
          cost,
          price,
          cost === null ? null : Math.round(stock * cost * 100) / 100,
          price === null ? null : Math.round(stock * price * 100) / 100,
        ];
      }),
      totals: { label: t("Total", "Total"), columns: [9, 10] },
    });
  }

  if (want("sales")) {
    const data = await rows<{ day: string; hour: string; number: number; product: string; label: string; unit: string; quantity: string; unit_price: string; line_total: string; method: string | null }>(
      sql`select (s.created_at at time zone ${tz})::date::text as day, to_char(s.created_at at time zone ${tz}, 'HH24:MI') as hour,
                 s.number, l.product_name as product, l.variant_label as label, l.unit, l.quantity, l.unit_price, l.line_total,
                 s.payment_method as method
          from sales.sale_lines l join sales.sales s on s.id = l.sale_id
          where s.status = 'completed' and (s.created_at at time zone ${tz})::date between ${range.from}::date and ${range.to}::date
          order by s.created_at, l.position`,
    );
    sheets.push({
      name: t("Ventas", "Sales"),
      columns: [
        { header: t("Fecha", "Date"), type: "date" },
        { header: t("Hora", "Time") },
        { header: t("Venta", "Sale"), type: "number" },
        { header: t("Producto", "Product") },
        { header: t("Variante", "Variant") },
        { header: t("Cantidad", "Quantity"), type: "number" },
        { header: t("Unidad", "Unit") },
        { header: t("Precio", "Price"), type: "money" },
        { header: t("Importe", "Amount"), type: "money" },
        { header: t("Medio de pago", "Payment method") },
      ],
      rows: data.map((r) => [
        r.day,
        r.hour,
        r.number,
        r.product,
        variantOf(r.label),
        toNumber(r.quantity),
        r.unit,
        toNumber(r.unit_price),
        toNumber(r.line_total),
        r.method ?? "",
      ]),
      totals: { label: t("Total", "Total"), columns: [8] },
    });
  }

  if (want("finance")) {
    const categories = new Map(
      [...(await deps.setup.listCategories("income", tx)), ...(await deps.setup.listCategories("expense", tx))].map((c) => [c.id, c.name]),
    );
    const data = await rows<{ day: string; number: number; kind: string; category_id: string; description: string | null; amount: string; method: string | null; source: string }>(
      sql`select occurred_on::text as day, number, kind, category_id, description, amount, payment_method as method, source
          from finance.transactions
          where status = 'active' and occurred_on between ${range.from}::date and ${range.to}::date
          order by occurred_on, number`,
    );
    const sources: Record<string, string> = {
      manual: t("Manual", "Manual"),
      sale: t("Venta", "Sale"),
      purchase: t("Compra", "Purchase"),
      recurring: t("Fijo", "Recurring"),
    };
    sheets.push({
      name: t("Ingresos y gastos", "Income and expenses"),
      columns: [
        { header: t("Fecha", "Date"), type: "date" },
        { header: "#", type: "number" },
        { header: t("Categoría", "Category") },
        { header: t("Descripción", "Description") },
        { header: t("Ingreso", "Income"), type: "money" },
        { header: t("Gasto", "Expense"), type: "money" },
        { header: t("Medio de pago", "Payment method") },
        { header: t("Origen", "Source") },
      ],
      rows: data.map((r) => [
        r.day,
        r.number,
        categories.get(r.category_id) ?? "",
        r.description ?? "",
        r.kind === "income" ? toNumber(r.amount) : null,
        r.kind === "expense" ? toNumber(r.amount) : null,
        r.method ?? "",
        sources[r.source] ?? r.source,
      ]),
      totals: { label: t("Total", "Total"), columns: [4, 5] },
    });
  }

  if (want("purchases")) {
    const data = await rows<{ day: string; number: number; supplier: string | null; invoice: string | null; product: string; label: string; quantity: string; unit_cost: string; line_total: string }>(
      sql`select p.occurred_on::text as day, p.number, p.supplier, p.invoice_number as invoice, l.product_name as product,
                 l.variant_label as label, l.quantity, l.unit_cost, l.line_total
          from inventory.purchase_lines l join inventory.purchases p on p.id = l.purchase_id
          where p.status = 'active' and p.occurred_on between ${range.from}::date and ${range.to}::date
          order by p.occurred_on, p.number, l.position`,
    );
    sheets.push({
      name: t("Compras", "Purchases"),
      columns: [
        { header: t("Fecha", "Date"), type: "date" },
        { header: t("Compra", "Purchase"), type: "number" },
        { header: t("Proveedor", "Supplier") },
        { header: t("Factura", "Invoice") },
        { header: t("Producto", "Product") },
        { header: t("Variante", "Variant") },
        { header: t("Cantidad", "Quantity"), type: "number" },
        { header: t("Costo", "Cost"), type: "money" },
        { header: t("Importe", "Amount"), type: "money" },
      ],
      rows: data.map((r) => [
        r.day,
        r.number,
        r.supplier ?? "",
        r.invoice ?? "",
        r.product,
        variantOf(r.label),
        toNumber(r.quantity),
        toNumber(r.unit_cost),
        toNumber(r.line_total),
      ]),
      totals: { label: t("Total", "Total"), columns: [8] },
    });
  }

  return sheets;
}
