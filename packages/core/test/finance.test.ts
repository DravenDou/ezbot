import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { DomainError, localDateParts } from "../src/index.ts";
import { setupHardwareStore, useCore } from "./helpers.ts";

const core = useCore();
const TZ = "America/La_Paz";

async function captureError(promise: Promise<unknown>): Promise<DomainError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof DomainError) return error;
    throw error;
  }
  throw new Error("Expected the operation to fail with a DomainError");
}

async function sellOneCable(quantity = 2) {
  const cable = await core.inventory.createProduct({ name: "Cable THW #12", category: "Electricidad", unit: "metro", price: 10, stock: 20 });
  return core.sales.createSale({ lines: [{ variantId: cable.variants[0]!.id, quantity }], paymentMethod: "Tarjeta" });
}

describe("recordTransaction (manual)", () => {
  it("records an expense with the category given by name, ignoring case and accents", async () => {
    await setupHardwareStore(core);

    const tx = await core.finance.recordTransaction({
      kind: "expense",
      category: "alquiler",
      amount: 500,
      occurredOn: "2026-12-01",
      description: "Diciembre",
    });

    expect(tx).toMatchObject({
      kind: "expense",
      amount: 500,
      occurredOn: "2026-12-01",
      description: "Diciembre",
      source: "manual",
      status: "active",
      category: { name: "Alquiler" },
    });
  });

  it("a category can be referenced by its system key, and the date defaults to today in the business timezone", async () => {
    await setupHardwareStore(core);
    const today = localDateParts(new Date(), TZ).date;

    const tx = await core.finance.recordTransaction({ kind: "income", category: "services", amount: 80 });

    expect(tx.category.name).toBe("Servicios");
    expect(tx.occurredOn).toBe(today);
  });

  it("amount must be greater than zero", async () => {
    await setupHardwareStore(core);

    await expect(core.finance.recordTransaction({ kind: "expense", category: "Alquiler", amount: 0 })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(core.finance.recordTransaction({ kind: "expense", category: "Alquiler", amount: -5 })).rejects.toMatchObject({ code: "VALIDATION" });
  });

  // La fila guarda el monto con 2 decimales: 0.004 sería 0.00 y violaría el CHECK transactions_amount_positive.
  it("an amount that rounds to zero at 2 decimals is VALIDATION, not a database error", async () => {
    await setupHardwareStore(core);

    await expect(core.finance.recordTransaction({ kind: "expense", category: "Alquiler", amount: 0.004 })).rejects.toMatchObject({
      code: "VALIDATION",
    });
    await expect(core.finance.recordTransaction({ kind: "expense", category: "Alquiler", amount: Number.NaN })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(core.finance.recordTransaction({ kind: "expense", category: "Alquiler", amount: 1e15 })).rejects.toMatchObject({ code: "VALIDATION" });
    expect(await core.finance.listTransactions()).toEqual([]);
  });

  it("an amount is stored (and announced) rounded to 2 decimals", async () => {
    await setupHardwareStore(core);

    const tx = await core.finance.recordTransaction({ kind: "expense", category: "Alquiler", amount: 0.005 });

    expect(tx.amount).toBe(0.01);
  });

  it("an unknown category is NOT_FOUND and lists the categories of that kind", async () => {
    await setupHardwareStore(core);

    const error = await captureError(core.finance.recordTransaction({ kind: "income", category: "Inventado", amount: 10 }));

    expect(error.code).toBe("NOT_FOUND");
    expect(error.details.available).toEqual(expect.arrayContaining(["Ventas", "Servicios", "Otros ingresos"]));
    expect(error.details.available).toHaveLength(3);
  });

  it("an invalid date or an unknown payment method is VALIDATION", async () => {
    await setupHardwareStore(core);

    await expect(core.finance.recordTransaction({ kind: "expense", category: "Alquiler", amount: 1, occurredOn: "2026/12/01" })).rejects.toMatchObject({
      code: "VALIDATION",
    });
    await expect(core.finance.recordTransaction({ kind: "expense", category: "Alquiler", amount: 1, paymentMethod: "Cheque" })).rejects.toMatchObject({
      code: "VALIDATION",
    });
  });

  it("attributes given by the field label are stored under the field key", async () => {
    await setupHardwareStore(core);

    const tx = await core.finance.recordTransaction({
      kind: "expense",
      category: "Alquiler",
      amount: 10,
      attributes: { "Nro. de comprobante": "F-001" },
    });

    expect(tx.attributes).toEqual({ receipt_number: "F-001" });
  });
});

describe("voidTransaction", () => {
  it("voids a manual movement and removes it from the summary", async () => {
    await setupHardwareStore(core);
    await core.finance.recordTransaction({ kind: "income", category: "Ventas", amount: 100, occurredOn: "2026-12-02" });
    const rent = await core.finance.recordTransaction({ kind: "expense", category: "Alquiler", amount: 40, occurredOn: "2026-12-03" });

    const voided = await core.finance.voidTransaction({ last: true }, "se cargó dos veces");

    expect(voided).toMatchObject({ id: rent.id, status: "voided", voidReason: "se cargó dos veces" });
    const summary = await core.finance.summary({ from: "2026-12-01", to: "2026-12-31" });
    expect(summary.income).toBe(100);
    expect(summary.expense).toBe(0);
  });

  it("voids by number and voiding twice is ALREADY_VOIDED", async () => {
    await setupHardwareStore(core);
    const tx = await core.finance.recordTransaction({ kind: "expense", category: "Alquiler", amount: 40, occurredOn: "2026-12-03" });

    await core.finance.voidTransaction({ number: tx.number }, null);

    await expect(core.finance.voidTransaction({ number: tx.number }, null)).rejects.toMatchObject({ code: "ALREADY_VOIDED" });
  });

  it("a movement that comes from a sale cannot be voided directly; the sale stays completed", async () => {
    await setupHardwareStore(core);
    const { sale } = await sellOneCable(2);
    const [saleMovement] = await core.finance.listTransactions();

    const error = await captureError(core.finance.voidTransaction({ id: saleMovement!.id }, "error"));

    expect(error.code).toBe("VALIDATION");
    expect(error.details).toMatchObject({ source: "sale", sourceId: sale.id });
    expect((await core.sales.getSale(sale.id)).status).toBe("completed");
    expect((await core.finance.getTransaction(saleMovement!.id)).status).toBe("active");
  });

  it("{ last: true } skips sale and purchase movements, so with only those it is NOT_FOUND", async () => {
    await setupHardwareStore(core);
    await sellOneCable(1);

    await expect(core.finance.voidTransaction({ last: true }, null)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("a movement that comes from a purchase cannot be voided directly", async () => {
    await setupHardwareStore(core);
    const nails = await core.inventory.createProduct({ name: "Clavo", category: "Herramientas manuales", unit: "caja" });
    await core.inventory.recordPurchase({ lines: [{ variantId: nails.variants[0]!.id, quantity: 2, unitCost: 3 }] });
    const [purchaseMovement] = await core.finance.listTransactions();

    await expect(core.finance.voidTransaction({ id: purchaseMovement!.id }, null)).rejects.toMatchObject({
      code: "VALIDATION",
      details: { source: "purchase" },
    });
  });
});

describe("summary", () => {
  it("summarizes an explicit date range (inclusive) with totals, balance and breakdown by category and day", async () => {
    await setupHardwareStore(core);
    await core.finance.recordTransaction({ kind: "income", category: "Ventas", amount: 100, occurredOn: "2026-11-05" });
    await core.finance.recordTransaction({ kind: "income", category: "Servicios", amount: 50, occurredOn: "2026-11-20" });
    await core.finance.recordTransaction({ kind: "expense", category: "Alquiler", amount: 200, occurredOn: "2026-11-01" });
    await core.finance.recordTransaction({ kind: "expense", category: "Sueldos", amount: 60, occurredOn: "2026-11-30" });
    // Fuera del rango:
    await core.finance.recordTransaction({ kind: "expense", category: "Alquiler", amount: 30, occurredOn: "2026-12-02" });

    const summary = await core.finance.summary({ from: "2026-11-01", to: "2026-11-30" });

    expect(summary).toMatchObject({ from: "2026-11-01", to: "2026-11-30", currency: "USD", income: 150, expense: 260, balance: -110 });
    expect(summary.incomeByCategory.map((c) => [c.category, c.total, c.count])).toEqual([
      ["Ventas", 100, 1],
      ["Servicios", 50, 1],
    ]);
    expect(summary.expenseByCategory.map((c) => [c.category, c.total, c.count])).toEqual([
      ["Alquiler", 200, 1],
      ["Sueldos", 60, 1],
    ]);
    expect(summary.byDay.map((d) => [d.day, d.income, d.expense])).toEqual([
      ["2026-11-01", 0, 200],
      ["2026-11-05", 100, 0],
      ["2026-11-20", 50, 0],
      ["2026-11-30", 0, 60],
    ]);
  });

  it("without dates the summary covers the current month up to today in the business timezone", async () => {
    await setupHardwareStore(core);
    const today = localDateParts(new Date(), TZ).date;

    const summary = await core.finance.summary();

    expect(summary.from).toBe(`${today.slice(0, 7)}-01`);
    expect(summary.to).toBe(today);
  });
});

describe("personal_finance template", () => {
  it("records personal incomes and expenses with personal categories and payment methods", async () => {
    await core.setup.applyTemplate({ type: "personal_finance", locale: "es", currency: "USD", timezone: TZ });

    const groceries = await core.finance.recordTransaction({
      kind: "expense",
      category: "supermercado",
      amount: 25.5,
      occurredOn: "2026-11-10",
      paymentMethod: "debito",
    });
    expect(groceries).toMatchObject({ paymentMethod: "Débito", category: { name: "Supermercado" } });

    const salary = await core.finance.recordTransaction({ kind: "income", category: "salary", amount: 1000, occurredOn: "2026-11-01" });
    expect(salary.category.name).toBe("Sueldo");

    const summary = await core.finance.summary({ from: "2026-11-01", to: "2026-11-30" });
    expect(summary).toMatchObject({ income: 1000, expense: 25.5, balance: 974.5 });
  });

  it("the personal template has no transaction fields, so attributes are rejected", async () => {
    await core.setup.applyTemplate({ type: "personal_finance", locale: "es", currency: "USD", timezone: TZ });

    await expect(
      core.finance.recordTransaction({ kind: "expense", category: "Entretenimiento", amount: 5, attributes: { Algo: "x" } }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
  });
});

describe("movements created by sales and purchases", () => {
  it("a sale creates an income movement in 'Ventas' linked to the sale, with its payment method", async () => {
    await setupHardwareStore(core);

    const { sale } = await sellOneCable(2);

    const movements = await core.finance.listTransactions();
    expect(movements).toEqual([
      expect.objectContaining({
        kind: "income",
        amount: 20,
        source: "sale",
        sourceId: sale.id,
        paymentMethod: "Tarjeta",
        description: "Venta #1",
        category: expect.objectContaining({ name: "Ventas" }),
      }),
    ]);
  });

  it("voiding a sale voids its income movement, so the summary drops it", async () => {
    await setupHardwareStore(core);
    await sellOneCable(2);

    await core.sales.voidSale({ last: true }, "error");

    const [movement] = await core.finance.listTransactions();
    expect(movement?.status).toBe("voided");
    expect((await core.finance.summary()).income).toBe(0);
  });

  it("a purchase creates an expense in 'Compras de mercadería' that voiding the purchase reverses", async () => {
    await setupHardwareStore(core);
    const martillo = await core.inventory.createProduct({ name: "Martillo", category: "Herramientas manuales", unit: "unidad" });
    const purchase = await core.inventory.recordPurchase({
      supplier: "Distribuidora Andina",
      lines: [{ variantId: martillo.variants[0]!.id, quantity: 6, unitCost: 7 }],
    });

    const [expense] = await core.finance.listTransactions();
    expect(expense).toMatchObject({
      kind: "expense",
      amount: 42,
      source: "purchase",
      sourceId: purchase.id,
      description: "Compra a Distribuidora Andina",
      category: { name: "Compras de mercadería" },
      status: "active",
    });

    await core.inventory.voidPurchase(purchase.id, "error");

    expect((await core.finance.getTransaction(expense!.id)).status).toBe("voided");
  });

  it("a sale or purchase that totals 0.00 (a gift, a sample) succeeds and records no movement", async () => {
    await setupHardwareStore(core);
    const gift = await core.inventory.createProduct({ name: "Muestra", category: "Electricidad", unit: "unidad", price: 0, stock: 3 });
    const variantId = gift.variants[0]!.id;

    const { sale } = await core.sales.createSale({ lines: [{ variantId, quantity: 1 }] });
    const purchase = await core.inventory.recordPurchase({ lines: [{ variantId, quantity: 2, unitCost: 0.004 }] });

    expect(sale.total).toBe(0);
    expect(purchase.total).toBe(0);
    expect(await core.finance.listTransactions()).toEqual([]);
    // Anularlas tampoco falla aunque no haya movimiento vinculado.
    await core.sales.voidSale({ id: sale.id }, "prueba");
    await core.inventory.voidPurchase(purchase.id, "prueba");
    expect((await core.inventory.getVariant(variantId)).variant.stock).toBe(3);
  });

  it("with the finance module disabled, a sale records no movement", async () => {
    await setupHardwareStore(core);
    await core.setup.disableModule("finance");

    await sellOneCable(1);

    expect(await core.finance.listTransactions()).toEqual([]);
  });

  it("a personal_finance business that enables sales gets a 'Ventas' income category created by its first sale", async () => {
    await core.setup.applyTemplate({ type: "personal_finance", locale: "es", currency: "USD", timezone: TZ });
    expect((await core.setup.listCategories("income")).map((c) => c.name)).not.toContain("Ventas");

    await core.setup.enableModule("sales");
    await core.setup.createCategory({ module: "inventory", name: "Papelería" });
    const notebook = await core.inventory.createProduct({ name: "Cuaderno", category: "Papelería", unit: "unidad", price: 3, stock: 10 });

    const { sale } = await core.sales.createSale({ lines: [{ variantId: notebook.variants[0]!.id, quantity: 2 }], paymentMethod: "Efectivo" });

    const ventas = (await core.setup.listCategories("income")).filter((c) => c.name === "Ventas");
    expect(ventas).toHaveLength(1);
    expect(ventas[0]).toMatchObject({ key: "sales", origin: "template" });
    expect(await core.finance.listTransactions()).toEqual([
      expect.objectContaining({
        kind: "income",
        amount: 6,
        source: "sale",
        sourceId: sale.id,
        category: { id: ventas[0]!.id, name: "Ventas" },
        description: "Venta #1",
      }),
    ]);

    // La segunda venta reutiliza la categoría: no se crea otra.
    await core.sales.createSale({ lines: [{ variantId: notebook.variants[0]!.id, quantity: 1 }] });
    expect((await core.setup.listCategories("income")).filter((c) => c.name === "Ventas")).toHaveLength(1);
  });

  it("an unknown variant id in a sale does not leave a movement behind", async () => {
    await setupHardwareStore(core);

    await expect(core.sales.createSale({ lines: [{ variantId: randomUUID(), quantity: 1, unitPrice: 1 }] })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    expect(await core.finance.listTransactions()).toEqual([]);
  });
});
