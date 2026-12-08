import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { DomainError, localDateParts } from "../src/index.ts";
import { setupHardwareStore, useCore } from "./helpers.ts";

const core = useCore();

async function captureError(promise: Promise<unknown>): Promise<DomainError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof DomainError) return error;
    throw error;
  }
  throw new Error("Expected the operation to fail with a DomainError");
}

const HARDWARE_TZ = "America/La_Paz";

describe("createSale", () => {
  it("requires the sales module: MODULE_INACTIVE on a personal_finance business", async () => {
    await core.setup.applyTemplate({ type: "personal_finance", locale: "es", currency: "USD", timezone: HARDWARE_TZ });

    await expect(core.sales.createSale({ lines: [{ variantId: randomUUID(), quantity: 1 }] })).rejects.toMatchObject({
      code: "MODULE_INACTIVE",
      details: { module: "sales" },
    });
  });

  it("a line with no price is VALIDATION and names the products without price; nothing is recorded", async () => {
    await setupHardwareStore(core);
    const free = await core.inventory.createProduct({ name: "Sin precio", category: "Electricidad", unit: "unidad", stock: 5 });
    const priced = await core.inventory.createProduct({ name: "Con precio", category: "Electricidad", unit: "unidad", stock: 5, price: 2 });
    const freeId = free.variants[0]!.id;

    const error = await captureError(
      core.sales.createSale({
        lines: [
          { variantId: priced.variants[0]!.id, quantity: 1 },
          { variantId: freeId, quantity: 1 },
        ],
      }),
    );

    expect(error.code).toBe("VALIDATION");
    expect(error.details.missing).toEqual(["Sin precio (Única)"]);
    expect((await core.inventory.getVariant(freeId)).variant.stock).toBe(5);
    expect(await core.sales.listSales()).toEqual([]);
  });

  it("unitPrice overrides the product price for that line only", async () => {
    await setupHardwareStore(core);
    const cable = await core.inventory.createProduct({ name: "Cable THW #12", category: "Electricidad", unit: "metro", price: 1.2, stock: 50 });
    const variantId = cable.variants[0]!.id;

    const { sale } = await core.sales.createSale({ lines: [{ variantId, quantity: 2, unitPrice: 1.5 }] });

    expect(sale.total).toBe(3);
    expect(sale.lines[0]).toMatchObject({
      productName: "Cable THW #12",
      variantLabel: "Única",
      unit: "metro",
      quantity: 2,
      unitPrice: 1.5,
      lineTotal: 3,
    });
    expect((await core.inventory.getVariant(variantId)).variant.price).toBe(1.2);
  });

  it("lines of the same variant are merged when checking stock: 2+2 of a variant with 3 fails and records nothing", async () => {
    await setupHardwareStore(core);
    const nails = await core.inventory.createProduct({ name: "Clavo", category: "Herramientas manuales", unit: "caja", price: 2, stock: 3 });
    const variantId = nails.variants[0]!.id;

    const error = await captureError(
      core.sales.createSale({
        lines: [
          { variantId, quantity: 2 },
          { variantId, quantity: 2 },
        ],
      }),
    );

    expect(error.code).toBe("INSUFFICIENT_STOCK");
    expect(error.details.shortages).toEqual([expect.objectContaining({ productName: "Clavo", available: 3, requested: 4 })]);
    expect((await core.inventory.getVariant(variantId)).variant.stock).toBe(3);
    expect(await core.sales.listSales()).toEqual([]);
    expect(await core.finance.listTransactions()).toEqual([]);
    expect((await core.activity.listRecent()).map((e) => e.type)).not.toContain("sale.created");
  });

  it("two lines of the same variant that fit in the stock are both recorded", async () => {
    await setupHardwareStore(core);
    const nails = await core.inventory.createProduct({ name: "Clavo", category: "Herramientas manuales", unit: "caja", price: 2, stock: 3 });
    const variantId = nails.variants[0]!.id;

    const { sale } = await core.sales.createSale({
      lines: [
        { variantId, quantity: 2 },
        { variantId, quantity: 1 },
      ],
    });

    expect(sale.lines).toHaveLength(2);
    expect(sale.total).toBe(6);
    expect((await core.inventory.getVariant(variantId)).variant.stock).toBe(0);
  });

  it("an unknown payment method is VALIDATION and lists the allowed ones", async () => {
    await setupHardwareStore(core);
    const nails = await core.inventory.createProduct({ name: "Clavo", category: "Herramientas manuales", unit: "caja", price: 2, stock: 3 });

    const error = await captureError(core.sales.createSale({ lines: [{ variantId: nails.variants[0]!.id, quantity: 1 }], paymentMethod: "Bitcoin" }));

    expect(error.code).toBe("VALIDATION");
    expect(error.details.allowed).toEqual(["Efectivo", "Tarjeta", "Transferencia", "QR"]);
  });

  it("a payment method given in another case is stored in its canonical spelling", async () => {
    await setupHardwareStore(core);
    const nails = await core.inventory.createProduct({ name: "Clavo", category: "Herramientas manuales", unit: "caja", price: 2, stock: 3 });

    const { sale } = await core.sales.createSale({ lines: [{ variantId: nails.variants[0]!.id, quantity: 1 }], paymentMethod: "tarjeta" });

    expect(sale.paymentMethod).toBe("Tarjeta");
  });

  it("returns the low-stock items the sale produced", async () => {
    await setupHardwareStore(core);
    // Herramientas manuales tiene mínimo 3.
    const hammer = await core.inventory.createProduct({ name: "Martillo", category: "Herramientas manuales", unit: "unidad", price: 12.5, stock: 6 });

    const { lowStock } = await core.sales.createSale({ lines: [{ variantId: hammer.variants[0]!.id, quantity: 4 }] });

    expect(lowStock).toEqual([expect.objectContaining({ productName: "Martillo", stock: 2, minStock: 3 })]);
  });

  it("quantities must be greater than zero and prices must not be negative", async () => {
    await setupHardwareStore(core);
    const nails = await core.inventory.createProduct({ name: "Clavo", category: "Herramientas manuales", unit: "caja", price: 2, stock: 3 });
    const variantId = nails.variants[0]!.id;

    await expect(core.sales.createSale({ lines: [{ variantId, quantity: 0 }] })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(core.sales.createSale({ lines: [{ variantId, quantity: 1, unitPrice: -1 }] })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(core.sales.createSale({ lines: [] })).rejects.toMatchObject({ code: "VALIDATION" });
  });
});

describe("voidSale", () => {
  it("voids by number, gives the stock back and marks the sale voided", async () => {
    await setupHardwareStore(core);
    const cable = await core.inventory.createProduct({ name: "Cable THW #12", category: "Electricidad", unit: "metro", price: 1, stock: 10 });
    const variantId = cable.variants[0]!.id;
    const first = await core.sales.createSale({ lines: [{ variantId, quantity: 2 }] });
    await core.sales.createSale({ lines: [{ variantId, quantity: 3 }] });
    expect(first.sale.number).toBe(1);

    const voided = await core.sales.voidSale({ number: 1 }, "error de caja");

    expect(voided).toMatchObject({ number: 1, status: "voided", voidReason: "error de caja" });
    expect((await core.inventory.getVariant(variantId)).variant.stock).toBe(7);
  });

  it("{ last: true } voids the most recent completed sale and leaves the older one alone", async () => {
    await setupHardwareStore(core);
    const cable = await core.inventory.createProduct({ name: "Cable THW #12", category: "Electricidad", unit: "metro", price: 1, stock: 10 });
    const variantId = cable.variants[0]!.id;
    await core.sales.createSale({ lines: [{ variantId, quantity: 2 }] });
    await core.sales.createSale({ lines: [{ variantId, quantity: 3 }] });

    const voided = await core.sales.voidSale({ last: true }, null);

    expect(voided.number).toBe(2);
    const older = (await core.sales.listSales()).find((s) => s.number === 1)!;
    expect(older.status).toBe("completed");
  });

  it("voiding the same sale twice is ALREADY_VOIDED", async () => {
    await setupHardwareStore(core);
    const cable = await core.inventory.createProduct({ name: "Cable THW #12", category: "Electricidad", unit: "metro", price: 1, stock: 10 });
    await core.sales.createSale({ lines: [{ variantId: cable.variants[0]!.id, quantity: 2 }] });
    await core.sales.voidSale({ number: 1 }, null);

    await expect(core.sales.voidSale({ number: 1 }, null)).rejects.toMatchObject({ code: "ALREADY_VOIDED" });
  });

  it("{ last: true } with no completed sale is NOT_FOUND", async () => {
    await setupHardwareStore(core);

    await expect(core.sales.voidSale({ last: true }, null)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

// report() agrupa y ordena byDay por la posición de la columna: repetir la expresión con el huso horario como
// parámetro ($n) hacía que Postgres la viera distinta y lanzara 42803 "must appear in the GROUP BY clause".
describe("report", () => {
  it("reports count, total, average ticket, payment methods and top products; voided sales are excluded", async () => {
    await setupHardwareStore(core);
    const today = localDateParts(new Date(), HARDWARE_TZ).date;
    const cable = (await core.inventory.createProduct({ name: "Cable THW #12", category: "Electricidad", unit: "metro", price: 10, stock: 20 })).variants[0]!.id;
    const nails = (await core.inventory.createProduct({ name: "Clavo", category: "Herramientas manuales", unit: "caja", price: 4, stock: 20 })).variants[0]!.id;

    await core.sales.createSale({
      lines: [
        { variantId: cable, quantity: 2 },
        { variantId: nails, quantity: 1 },
      ],
      paymentMethod: "Efectivo",
    });
    await core.sales.createSale({ lines: [{ variantId: cable, quantity: 1 }], paymentMethod: "Tarjeta" });
    await core.sales.createSale({ lines: [{ variantId: nails, quantity: 5 }], paymentMethod: "Tarjeta" });
    await core.sales.voidSale({ number: 3 }, "cliente devolvió");

    const report = await core.sales.report({ from: today, to: today });

    expect(report).toMatchObject({ from: today, to: today, currency: "USD", count: 2, total: 34, averageTicket: 17 });
    const byMethod = Object.fromEntries(report.byPaymentMethod.map((m) => [m.method, m]));
    expect(byMethod.Efectivo).toMatchObject({ count: 1, total: 24 });
    expect(byMethod.Tarjeta).toMatchObject({ count: 1, total: 10 });
    expect(report.topProducts).toEqual([
      expect.objectContaining({ productName: "Cable THW #12", quantity: 3, total: 30 }),
      expect.objectContaining({ productName: "Clavo", quantity: 1, total: 4 }),
    ]);
    expect(report.byDay).toEqual([{ day: today, count: 2, total: 34 }]);
  });

  it("with no dates the report covers today in the business timezone", async () => {
    await setupHardwareStore(core);
    const today = localDateParts(new Date(), HARDWARE_TZ).date;
    const nails = await core.inventory.createProduct({ name: "Clavo", category: "Herramientas manuales", unit: "caja", price: 4, stock: 5 });
    await core.sales.createSale({ lines: [{ variantId: nails.variants[0]!.id, quantity: 1 }] });

    const report = await core.sales.report();

    expect(report).toMatchObject({ from: today, to: today, count: 1, total: 4 });
  });

  it("a range with no sales reports zeros", async () => {
    await setupHardwareStore(core);

    const report = await core.sales.report({ from: "2000-01-01", to: "2000-01-02" });

    expect(report).toMatchObject({ count: 0, total: 0, averageTicket: 0, byPaymentMethod: [], topProducts: [] });
  });
});
