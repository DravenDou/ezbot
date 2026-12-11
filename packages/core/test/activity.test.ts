import pg from "pg";
import { describe, expect, it } from "vitest";
import { ACTIVITY_CHANNEL } from "../src/index.ts";
import { TEST_URL } from "./env.ts";
import { setupHardwareStore, useCore } from "./helpers.ts";

const core = useCore();

const hardwareEs = { type: "hardware_store", locale: "es", currency: "USD", timezone: "America/La_Paz" } as const;

type Notice = { channel: string; payload: { id: number; type: string; data?: Record<string, unknown>; createdAt?: string; truncated?: boolean } };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(check: () => boolean, timeoutMs = 5000): Promise<void> {
  const started = Date.now();
  while (!check()) {
    if (Date.now() - started > timeoutMs) throw new Error("Timed out waiting for the activity notification");
    await sleep(25);
  }
}

/** Abre una conexión aparte que escucha el canal del dashboard, como haría el proceso que lo sirve. */
async function withListener(fn: (notices: Notice[]) => Promise<void>): Promise<void> {
  const client = new pg.Client({ connectionString: TEST_URL });
  const notices: Notice[] = [];
  client.on("notification", (msg) => notices.push({ channel: msg.channel, payload: JSON.parse(msg.payload ?? "{}") }));
  await client.connect();
  try {
    await client.query(`LISTEN ${ACTIVITY_CHANNEL}`);
    await fn(notices);
  } finally {
    await client.end();
  }
}

async function latestActivityId(): Promise<number> {
  return (await core.activity.listRecent({ limit: 1 }))[0]?.id ?? 0;
}

/** Tipos de evento escritos por `op` (filas nuevas del feed). */
async function recorded(op: () => Promise<unknown>): Promise<string[]> {
  const mark = await latestActivityId();
  await op();
  return (await core.activity.listRecent({ limit: 500 })).filter((row) => row.id > mark).map((row) => row.type);
}

describe("activity rows", () => {
  it("setup operations each write their activity row", async () => {
    expect(await recorded(() => core.setup.applyTemplate(hardwareEs))).toEqual(["business.configured"]);
    expect(await recorded(() => core.setup.updateSettings({ name: "Ferretería Don Pepe" }))).toEqual(["business.settings_updated"]);
    expect(await recorded(() => core.setup.disableModule("sales"))).toEqual(["module.disabled"]);
    expect(await recorded(() => core.setup.enableModule("sales"))).toEqual(["module.enabled"]);
    expect(await recorded(() => core.setup.createCategory({ module: "inventory", name: "Bicicletas" }))).toEqual(["category.created"]);
    expect(await recorded(() => core.setup.addField({ entity: "product", label: "Peso", type: "number" }))).toEqual(["field.added"]);
  });

  it("category, field-option, unit and payment-method changes write their activity row, and no-ops write none", async () => {
    await core.setup.applyTemplate(hardwareEs);
    const bikes = await core.setup.createCategory({ module: "inventory", name: "Bicicletas" });

    expect(await recorded(() => core.setup.updateCategory(bikes.id, { name: "Bicis", defaultMinStock: 2 }))).toEqual(["category.updated"]);
    expect(await recorded(() => core.setup.updateCategory(bikes.id, {}))).toEqual([]);

    expect(await recorded(() => core.setup.addFieldOption("product", "material", "Cemento"))).toEqual(["field.option_added"]);
    expect(await recorded(() => core.setup.addFieldOption("product", "material", "CEMENTO"))).toEqual([]);

    expect(await recorded(() => core.setup.addUnit("Docena"))).toEqual(["business.settings_updated"]);
    expect(await recorded(() => core.setup.addUnit("docena"))).toEqual([]);
    expect(await recorded(() => core.setup.addPaymentMethod("Cheque"))).toEqual(["business.settings_updated"]);
    expect(await recorded(() => core.setup.addPaymentMethod("cheque"))).toEqual([]);
  });

  it("those events carry what the dashboard needs to describe them", async () => {
    await core.setup.applyTemplate(hardwareEs);
    const bikes = await core.setup.createCategory({ module: "inventory", name: "Bicicletas" });
    const mark = await latestActivityId();

    await core.setup.updateCategory(bikes.id, { name: "Bicis" });
    const field = await core.setup.addFieldOption("product", "material", "Cemento");
    await core.setup.addUnit("Docena");
    await core.setup.addPaymentMethod("Cheque");

    const events = (await core.activity.listRecent({ limit: 50 })).filter((e) => e.id > mark).sort((a, b) => a.id - b.id);
    expect(events.map((e) => e.type)).toEqual(["category.updated", "field.option_added", "business.settings_updated", "business.settings_updated"]);
    expect(events[0]!.data).toEqual({ categoryId: bikes.id, module: "inventory", name: "Bicis", changes: { name: "Bicis" } });
    expect(events[1]!.data).toEqual({ fieldId: field.id, entity: "product", key: "material", option: "Cemento" });
    expect(events[2]!.data).toEqual({ changes: { units: expect.arrayContaining(["Docena"]) } });
    expect(events[3]!.data).toEqual({ changes: { paymentMethods: expect.arrayContaining(["Cheque"]) } });
  });

  it("creating a product with a new unit also records the unit as a settings change", async () => {
    await setupHardwareStore(core);

    const types = await recorded(() => core.inventory.createProduct({ name: "Pegamento", category: "Adhesivos y selladores", unit: "docena" }));

    expect([...types].sort()).toEqual(["business.settings_updated", "product.created"]);
  });

  it("inventory operations each write their activity row", async () => {
    await setupHardwareStore(core);
    const hammer = await core.inventory.createProduct({ name: "Martillo", category: "Herramientas manuales", unit: "unidad", price: 12.5, stock: 6 });
    const variantId = hammer.variants[0]!.id;

    expect(await recorded(() => core.inventory.createProduct({ name: "Clavo", category: "Electricidad", unit: "caja" }))).toEqual([
      "product.created",
    ]);
    expect(await recorded(() => core.inventory.addVariants(hammer.id, [{ options: { size: "16 oz" } }]))).toEqual(["product.updated"]);
    expect(await recorded(() => core.inventory.updateProduct(hammer.id, { name: "Martillo de uña" }))).toEqual(["product.updated"]);
    expect(await recorded(() => core.inventory.updateVariant(variantId, { price: 13 }))).toEqual(["product.updated"]);
    expect(await recorded(() => core.inventory.adjustStock({ variantId, delta: 2 }))).toEqual(["stock.adjusted"]);
    // Cae por debajo del mínimo de Herramientas manuales (3): además del ajuste, aparece stock.low.
    expect(await recorded(() => core.inventory.adjustStock({ variantId, setTo: 3 }))).toEqual(
      expect.arrayContaining(["stock.adjusted", "stock.low"]),
    );

    const purchaseTypes = await recorded(() =>
      core.inventory.recordPurchase({ supplier: "Andina", lines: [{ variantId, quantity: 2, unitCost: 7 }] }),
    );
    expect(purchaseTypes).toEqual(expect.arrayContaining(["purchase.recorded", "transaction.recorded"]));
  });

  it("sales and finance operations each write their activity rows, including the linked movements", async () => {
    await setupHardwareStore(core);
    const hammer = await core.inventory.createProduct({ name: "Martillo", category: "Herramientas manuales", unit: "unidad", price: 12.5, stock: 10 });
    const variantId = hammer.variants[0]!.id;

    expect(await recorded(() => core.finance.recordTransaction({ kind: "expense", category: "Alquiler", amount: 300 }))).toEqual([
      "transaction.recorded",
    ]);

    let saleId = "";
    const saleTypes = await recorded(async () => {
      saleId = (await core.sales.createSale({ lines: [{ variantId, quantity: 2 }] })).sale.id;
    });
    expect(saleTypes).toEqual(expect.arrayContaining(["sale.created", "transaction.recorded"]));

    const voidSaleTypes = await recorded(() => core.sales.voidSale({ id: saleId }, "error"));
    expect(voidSaleTypes).toEqual(expect.arrayContaining(["sale.voided", "transaction.voided"]));

    const manual = await core.finance.recordTransaction({ kind: "income", category: "Otros ingresos", amount: 5 });
    expect(await recorded(() => core.finance.voidTransaction({ id: manual.id }, null))).toEqual(["transaction.voided"]);
  });

  it("the feed is ordered newest first and can be paged with beforeId", async () => {
    await setupHardwareStore(core);
    for (const name of ["Cat uno", "Cat dos", "Cat tres"]) {
      await core.setup.createCategory({ module: "inventory", name });
    }

    const page1 = await core.activity.listRecent({ limit: 2 });
    const page2 = await core.activity.listRecent({ limit: 2, beforeId: page1[1]!.id });

    expect(page1[0]!.id).toBeGreaterThan(page1[1]!.id);
    expect(page1.map((e) => e.type)).toEqual(["category.created", "category.created"]);
    expect(page2[0]!.id).toBeLessThan(page1[1]!.id);
    expect(new Date(page1[0]!.createdAt).toISOString()).toBe(page1[0]!.createdAt);
  });
});

describe("pg_notify on the activity channel", () => {
  it("delivers each operation as a notification with the parsed {id, type, data} of its activity row", async () => {
    await withListener(async (notices) => {
      await setupHardwareStore(core);

      await waitFor(() => notices.some((n) => n.payload.type === "business.configured"));
      const notice = notices.find((n) => n.payload.type === "business.configured")!;
      expect(notice.channel).toBe(ACTIVITY_CHANNEL);
      expect(notice.payload).toEqual({
        id: expect.any(Number),
        type: "business.configured",
        data: expect.objectContaining({ businessType: "hardware_store", currency: "USD", timezone: "America/La_Paz" }),
        createdAt: expect.any(String),
      });

      const row = (await core.activity.listRecent({ limit: 50 })).find((e) => e.type === "business.configured");
      expect(notice.payload.id).toBe(row!.id);
    });
  });

  it("is not delivered until the transaction that wrote the event commits", async () => {
    await withListener(async (notices) => {
      await setupHardwareStore(core);
      await waitFor(() => notices.length >= 1);
      const before = notices.length;

      await core.db.transaction(async (tx) => {
        await core.inventory.createProduct({ name: "Clavo", category: "Herramientas manuales", unit: "caja" }, tx);
        await sleep(300);
        // Dentro de la transacción todavía no hay NOTIFY entregado.
        expect(notices.length).toBe(before);
      });

      await waitFor(() => notices.length > before);
      expect(notices.slice(before).map((n) => n.payload.type)).toEqual(["product.created"]);
    });
  });

  it("a failed sale (insufficient stock) sends no notification and writes no activity row", async () => {
    await withListener(async (notices) => {
      await setupHardwareStore(core);
      const nails = await core.inventory.createProduct({ name: "Clavo", category: "Herramientas manuales", unit: "caja", price: 2, stock: 1 });
      await waitFor(() => notices.filter((n) => n.payload.type === "product.created").length === 1);
      const mark = await latestActivityId();
      const noticesBefore = notices.length;

      await expect(core.sales.createSale({ lines: [{ variantId: nails.variants[0]!.id, quantity: 5 }] })).rejects.toMatchObject({
        code: "INSUFFICIENT_STOCK",
      });

      await sleep(300);
      expect(notices.length).toBe(noticesBefore);
      expect((await core.activity.listRecent({ limit: 50 })).filter((e) => e.id > mark)).toEqual([]);
    });
  });

  it("an event too big for NOTIFY (8000 bytes) is announced without its data but with its date, and the full data stays in the feed", async () => {
    await withListener(async (notices) => {
      await setupHardwareStore(core);
      const longName = `Clavo galvanizado de alta resistencia ${"x".repeat(250)}`;
      const nails = await core.inventory.createProduct({ name: longName, category: "Herramientas manuales", unit: "caja", price: 1, stock: 40 });
      const variantId = nails.variants[0]!.id;

      // 40 líneas del mismo nombre: el payload de sale.created supera el límite de NOTIFY.
      const { sale } = await core.sales.createSale({ lines: Array.from({ length: 40 }, () => ({ variantId, quantity: 1 })) });

      await waitFor(() => notices.some((n) => n.payload.type === "sale.created"));
      const notice = notices.find((n) => n.payload.type === "sale.created")!;
      // Misma forma que un aviso normal (el dashboard ordena por fecha): solo sin los datos.
      expect(notice.payload).toEqual({ id: expect.any(Number), type: "sale.created", data: {}, createdAt: expect.any(String), truncated: true });
      expect(Number.isNaN(Date.parse(notice.payload.createdAt!))).toBe(false);

      const row = (await core.activity.listRecent({ limit: 50 })).find((e) => e.type === "sale.created");
      expect(row?.data).toMatchObject({ saleId: sale.id, number: 1 });
      expect((row?.data.lines as unknown[]).length).toBe(40);
    });
  });
});
