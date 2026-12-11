import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { buildXlsx, computePrice, DomainError, firstMonthlyOn, localDateParts, nextOccurrence, orderQuantity } from "../src/index.ts";
import { setupHardwareStore, useCore } from "./helpers.ts";

const core = useCore();
const today = () => localDateParts(new Date(), "America/La_Paz").date;

async function product(name: string, extra: { stock?: number; price?: number; cost?: number; minStock?: number; category?: string } = {}) {
  const p = await core.inventory.createProduct({
    name,
    category: extra.category ?? "Herramientas manuales",
    unit: "unidad",
    stock: extra.stock ?? 10,
    price: extra.price ?? 20,
    cost: extra.cost,
    minStock: extra.minStock ?? 2,
  });
  return p.variants[0]!.id;
}

/** Lee un archivo del zip (solo lo que escribe buildXlsx: deflate, sin descriptores). */
function unzip(file: Buffer): Map<string, string> {
  const out = new Map<string, string>();
  let i = 0;
  while (file.readUInt32LE(i) === 0x04034b50) {
    const size = file.readUInt32LE(i + 18);
    const nameLength = file.readUInt16LE(i + 26);
    const name = file.subarray(i + 30, i + 30 + nameLength).toString("utf8");
    const start = i + 30 + nameLength;
    out.set(name, inflateRawSync(file.subarray(start, start + size)).toString("utf8"));
    i = start + size;
  }
  return out;
}

describe("restock plan by supplier", () => {
  it("orderQuantity covers the days asked and at least twice the minimum", () => {
    expect(orderQuantity({ stock: 2, minStock: 5, soldPerDay: 1 }, 14)).toBe(12);
    expect(orderQuantity({ stock: 1, minStock: 10, soldPerDay: 0.1 }, 14)).toBe(19);
    expect(orderQuantity({ stock: 50, minStock: 0, soldPerDay: 0 }, 14)).toBe(1);
  });

  it("groups what to order by the supplier of the last purchase, with the estimated cost", async () => {
    await setupHardwareStore(core);
    const hammer = await product("Martillo", { stock: 0, minStock: 3 });
    const pliers = await product("Alicate", { stock: 0, minStock: 2 });
    const glue = await product("Silicona", { stock: 1, minStock: 4, cost: 9 });
    await core.inventory.recordPurchase({ supplier: "Ferrosur", lines: [{ variantId: hammer, quantity: 1, unitCost: 30 }] });
    await core.inventory.recordPurchase({ supplier: "Ferrosur", lines: [{ variantId: pliers, quantity: 1, unitCost: 25 }] });
    await core.sales.createSale({ lines: [{ variantId: hammer, quantity: 1 }, { variantId: pliers, quantity: 1 }] });

    const plan = await core.insights.restockPlan();

    expect(plan.orders.map((o) => o.supplier)).toEqual(["Ferrosur", null]);
    const ferrosur = plan.orders[0]!;
    expect(ferrosur.lines.map((l) => l.name).sort()).toEqual(["Alicate", "Martillo"]);
    const hammerLine = ferrosur.lines.find((l) => l.name === "Martillo")!;
    expect(hammerLine.unitCost).toBe(30);
    expect(hammerLine.estimatedCost).toBe(30 * hammerLine.order);
    expect(ferrosur.estimatedTotal).toBe(ferrosur.lines.reduce((a, l) => a + (l.estimatedCost ?? 0), 0));
    // Sin compras: queda en el grupo sin proveedor, con el costo cargado en el producto.
    const noSupplier = plan.orders[1]!;
    expect(noSupplier.lines[0]).toMatchObject({ name: "Silicona", unitCost: 9 });
    expect(glue).toBeTruthy();
  });

  it("is empty when nothing needs restocking", async () => {
    await setupHardwareStore(core);
    await product("Martillo", { stock: 50, minStock: 2 });
    expect((await core.insights.restockPlan()).orders).toEqual([]);
  });
});

describe("bulk price changes", () => {
  it("computePrice applies the percent, the amount and the rounding", () => {
    expect(computePrice(100, { percent: 10 })).toBe(110);
    expect(computePrice(26, { percent: 10, roundTo: 0.5 })).toBe(28.5);
    expect(computePrice(6.5, { percent: 7, roundTo: 1 })).toBe(7);
    expect(computePrice(10, { amount: -2 })).toBe(8);
    expect(computePrice(1, { amount: -5 })).toBeNull();
  });

  it("previews without saving, then applies to one category only", async () => {
    await setupHardwareStore(core);
    const hammer = await product("Martillo", { price: 65 });
    const pliers = await product("Alicate", { price: 48 });
    const cable = await product("Cable 2.5 mm", { price: 6.5, category: "Electricidad" });

    const plan = await core.inventory.planPriceChange({ category: "Herramientas manuales", percent: 10, roundTo: 0.5 });
    expect(plan.lines.map((l) => [l.product, l.oldPrice, l.newPrice])).toEqual([
      ["Alicate", 48, 53],
      ["Martillo", 65, 71.5],
    ]);
    expect((await core.inventory.getVariant(hammer)).variant.price).toBe(65);

    const applied = await core.inventory.applyPriceChange({ category: "Herramientas manuales", percent: 10, roundTo: 0.5 });
    expect(applied.lines).toHaveLength(2);
    expect((await core.inventory.getVariant(hammer)).variant.price).toBe(71.5);
    expect((await core.inventory.getVariant(pliers)).variant.price).toBe(53);
    expect((await core.inventory.getVariant(cable)).variant.price).toBe(6.5);
    const [event] = await core.activity.listRecent({ limit: 1 });
    expect(event).toMatchObject({ type: "prices.changed", data: { count: 2, percent: 10, scope: "Herramientas manuales" } });
  });

  it("sets prices as a margin over cost and skips products without cost", async () => {
    await setupHardwareStore(core);
    await product("Martillo", { price: 65, cost: 40 });
    await product("Alicate", { price: 48 });
    const plan = await core.inventory.planPriceChange({ basis: "cost", percent: 50 });
    expect(plan.lines).toEqual([expect.objectContaining({ product: "Martillo", oldPrice: 65, newPrice: 60, cost: 40 })]);
    expect(plan.skipped).toEqual([{ product: "Alicate", variant: null, reason: "no_cost" }]);
  });

  it("applies only what the user approved: if a price changed while the approval waited, nothing changes", async () => {
    await setupHardwareStore(core);
    const hammer = await product("Martillo", { price: 65 });
    const pliers = await product("Alicate", { price: 48 });
    const change = { category: "Herramientas manuales", percent: 10, roundTo: 0.5 };
    const approved = (await core.inventory.planPriceChange(change)).lines;

    await core.inventory.updateVariant(hammer, { price: 70 });
    await expect(core.inventory.applyPriceChange(change, approved)).rejects.toMatchObject({ code: "STALE" });
    expect((await core.inventory.getVariant(hammer)).variant.price).toBe(70);
    expect((await core.inventory.getVariant(pliers)).variant.price).toBe(48);

    const fresh = (await core.inventory.planPriceChange(change)).lines;
    expect((await core.inventory.applyPriceChange(change, fresh)).lines).toHaveLength(2);
    expect((await core.inventory.getVariant(hammer)).variant.price).toBe(77);
  });

  it("nothing to change when asked means nothing changes later, even if there is something by then", async () => {
    await setupHardwareStore(core);
    const hammer = await product("Martillo", { price: 65 });
    await expect(core.inventory.applyPriceChange({ query: "Martillo", amount: 5 }, [])).rejects.toMatchObject({ code: "STALE" });
    expect((await core.inventory.getVariant(hammer)).variant.price).toBe(65);
  });

  it("refuses a change with nothing to do", async () => {
    await setupHardwareStore(core);
    await expect(core.inventory.planPriceChange({})).rejects.toBeInstanceOf(DomainError);
  });
});

describe("recurring expenses", () => {
  it("nextOccurrence keeps the day of the month and uses the last day in short months", () => {
    expect(nextOccurrence("2026-01-31", "monthly", 31)).toBe("2026-02-28");
    expect(nextOccurrence("2026-02-28", "monthly", 31)).toBe("2026-03-31");
    expect(nextOccurrence("2026-12-05", "monthly", 5)).toBe("2027-01-05");
    expect(nextOccurrence("2026-12-30", "weekly", null)).toBe("2027-01-06");
    expect(firstMonthlyOn("2026-12-09", 5)).toBe("2027-01-05");
    expect(firstMonthlyOn("2026-12-09", 15)).toBe("2026-12-15");
    expect(firstMonthlyOn("2026-12-09", 9)).toBe("2027-01-09");
  });

  it("records a due expense once, advances the next date and can be voided", async () => {
    await setupHardwareStore(core);
    const rent = await core.finance.addRecurring({ category: "Alquiler", amount: 2500, description: "Alquiler del local", startOn: today() });
    expect(rent).toMatchObject({ number: 1, nextOn: today(), frequency: "monthly", dayOfMonth: Number(today().slice(8, 10)) });

    const first = await core.finance.runDueRecurring();
    expect(first).toHaveLength(1);
    expect(first[0]!.transaction).toMatchObject({ kind: "expense", amount: 2500, source: "recurring", occurredOn: today(), description: "Alquiler del local" });
    expect(first[0]!.recurring.nextOn > today()).toBe(true);
    expect(await core.finance.runDueRecurring()).toHaveLength(0);

    const voided = await core.finance.voidTransaction({ number: first[0]!.transaction.number }, "no se pagó");
    expect(voided.status).toBe("voided");
  });

  it("lists, warns about upcoming ones and cancels by name", async () => {
    await setupHardwareStore(core);
    await core.finance.addRecurring({ category: "Sueldos", amount: 1800, description: "Sueldo de Ana", startOn: today() });
    await core.finance.addRecurring({ category: "Servicios básicos", amount: 120, description: "Internet", frequency: "weekly" });
    expect((await core.finance.listRecurring()).map((r) => r.description)).toEqual(["Sueldo de Ana", "Internet"]);
    expect((await core.finance.upcomingRecurring(3)).map((r) => r.description)).toEqual(["Sueldo de Ana"]);

    const cancelled = await core.finance.cancelRecurring({ description: "internet" });
    expect(cancelled.active).toBe(false);
    expect((await core.finance.listRecurring()).map((r) => r.description)).toEqual(["Sueldo de Ana"]);
  });

  it("rejects a start date in the past", async () => {
    await setupHardwareStore(core);
    await expect(core.finance.addRecurring({ category: "Alquiler", amount: 10, description: "x", startOn: "2020-01-01" })).rejects.toBeInstanceOf(DomainError);
  });
});

describe("excel export", () => {
  it("buildXlsx writes a workbook with header, typed cells and a totals row", () => {
    const file = buildXlsx(
      [
        {
          name: "Ventas: dic/2026",
          columns: [{ header: "Fecha", type: "date" }, { header: "Producto" }, { header: "Importe", type: "money" }],
          rows: [
            ["2026-12-01", "Cemento <50 kg>", 58],
            ["2026-12-02", "Martillo & co", 65.5],
          ],
          totals: { label: "Total", columns: [2] },
        },
      ],
      { currency: "Bs" },
    );
    const files = unzip(file);
    expect([...files.keys()]).toEqual([
      "[Content_Types].xml",
      "_rels/.rels",
      "xl/workbook.xml",
      "xl/_rels/workbook.xml.rels",
      "xl/styles.xml",
      "xl/worksheets/sheet1.xml",
    ]);
    expect(files.get("xl/workbook.xml")).toContain('name="Ventas  dic 2026"');
    const sheet = files.get("xl/worksheets/sheet1.xml")!;
    expect(sheet).toContain("Cemento &lt;50 kg&gt;");
    expect(sheet).toContain("Martillo &amp; co");
    expect(sheet).toContain('<c r="A2" s="4"><v>46357</v></c>');
    expect(sheet).toContain("<f>SUM(C2:C3)</f><v>123.5</v>");
    expect(files.get("xl/styles.xml")).toContain('formatCode="&quot;Bs &quot;#,##0.00"');
  });

  it("exports the inventory, the sales and the movements of the business", async () => {
    await setupHardwareStore(core);
    const hammer = await product("Martillo", { price: 65, cost: 40, stock: 5 });
    await core.sales.createSale({ lines: [{ variantId: hammer, quantity: 2 }], paymentMethod: "Efectivo" });

    const all = await core.insights.exportXlsx("all");
    expect(all.filename).toMatch(/^reporte_\d{4}-\d{2}-01_\d{4}-\d{2}-\d{2}\.xlsx$|^reporte_\d{4}-\d{2}-01\.xlsx$/);
    expect(all.sheets).toEqual([
      { name: "Inventario", rows: 1 },
      { name: "Ventas", rows: 1 },
      { name: "Ingresos y gastos", rows: 1 },
      { name: "Compras", rows: 0 },
    ]);
    const files = unzip(all.file);
    const inventory = files.get("xl/worksheets/sheet1.xml")!;
    expect(inventory).toContain("Martillo");
    expect(inventory).toContain("<v>120</v>");
    expect(files.get("xl/worksheets/sheet2.xml")).toContain("Efectivo");

    // Si hay LibreOffice, el archivo también tiene que abrir ahí.
    try {
      execFileSync("soffice", ["--version"], { stdio: "ignore", timeout: 10_000 });
    } catch {
      return;
    }
    const dir = mkdtempSync(join(tmpdir(), "xlsx-"));
    writeFileSync(join(dir, "r.xlsx"), all.file);
    execFileSync("soffice", ["--headless", "--convert-to", "csv", "--outdir", dir, join(dir, "r.xlsx")], { stdio: "ignore", timeout: 60_000 });
  });
});
