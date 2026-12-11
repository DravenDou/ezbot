import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { setupHardwareStore, useCore } from "./helpers.ts";

const core = useCore();

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Espera (sin fallar) a que alguna sesión quede bloqueada por un lock: así el orden de la carrera es determinista. */
async function waitUntilSomeoneIsBlocked(timeoutMs = 5000): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const result = await core.db.execute(
      sql`select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`,
    );
    if ((result.rows[0] as { n: number }).n > 0) return;
    await sleep(20);
  }
}

function outcomes(results: PromiseSettledResult<unknown>[]) {
  return {
    fulfilled: results.filter((r) => r.status === "fulfilled").length,
    rejectedCodes: results.flatMap((r) => (r.status === "rejected" ? [(r.reason as { code?: string }).code] : [])),
  };
}

describe("racing sales for the last units", () => {
  it("two concurrent sales for the last unit: exactly one succeeds, the other is INSUFFICIENT_STOCK, stock ends at 0", async () => {
    await setupHardwareStore(core);
    const nails = await core.inventory.createProduct({ name: "Clavo", category: "Herramientas manuales", unit: "caja", price: 2, stock: 1 });
    const variantId = nails.variants[0]!.id;

    const results = await Promise.allSettled([
      core.sales.createSale({ lines: [{ variantId, quantity: 1 }] }),
      core.sales.createSale({ lines: [{ variantId, quantity: 1 }] }),
    ]);

    expect(outcomes(results)).toEqual({ fulfilled: 1, rejectedCodes: ["INSUFFICIENT_STOCK"] });
    expect((await core.inventory.getVariant(variantId)).variant.stock).toBe(0);
    expect(await core.sales.listSales()).toHaveLength(1);
  });

  it("two concurrent sales of 2 for a stock of 3: one succeeds, the other is refused, and the stock never goes negative", async () => {
    await setupHardwareStore(core);
    const nails = await core.inventory.createProduct({ name: "Clavo", category: "Herramientas manuales", unit: "caja", price: 2, stock: 3 });
    const variantId = nails.variants[0]!.id;

    const results = await Promise.allSettled([
      core.sales.createSale({ lines: [{ variantId, quantity: 2 }] }),
      core.sales.createSale({ lines: [{ variantId, quantity: 2 }] }),
    ]);

    expect(outcomes(results)).toEqual({ fulfilled: 1, rejectedCodes: ["INSUFFICIENT_STOCK"] });
    expect((await core.inventory.getVariant(variantId)).variant.stock).toBe(1);
    const lowest = await core.db.execute(sql`select min(stock_after)::text as m from inventory.stock_movements`);
    expect(Number((lowest.rows[0] as { m: string }).m)).toBeGreaterThanOrEqual(0);
  });

  it("five concurrent single-unit sales for three units: exactly three succeed and the stock ends at 0", async () => {
    await setupHardwareStore(core);
    const nails = await core.inventory.createProduct({ name: "Clavo", category: "Herramientas manuales", unit: "caja", price: 2, stock: 3 });
    const variantId = nails.variants[0]!.id;

    const results = await Promise.allSettled(
      Array.from({ length: 5 }, () => core.sales.createSale({ lines: [{ variantId, quantity: 1 }] })),
    );

    expect(outcomes(results)).toEqual({ fulfilled: 3, rejectedCodes: ["INSUFFICIENT_STOCK", "INSUFFICIENT_STOCK"] });
    expect((await core.inventory.getVariant(variantId)).variant.stock).toBe(0);
    expect(await core.sales.listSales()).toHaveLength(3);
  });

  it("sales that list the same two variants in opposite order do not deadlock and both fit exactly", async () => {
    await setupHardwareStore(core);
    const a = (await core.inventory.createProduct({ name: "Cable", category: "Electricidad", unit: "metro", price: 1, stock: 10 })).variants[0]!.id;
    const b = (await core.inventory.createProduct({ name: "Tubo", category: "Plomería", unit: "unidad", price: 1, stock: 10 })).variants[0]!.id;

    const results = await Promise.allSettled(
      Array.from({ length: 10 }, (_, i) =>
        core.sales.createSale({
          lines: i % 2 === 0 ? [{ variantId: a, quantity: 1 }, { variantId: b, quantity: 1 }] : [{ variantId: b, quantity: 1 }, { variantId: a, quantity: 1 }],
        }),
      ),
    );

    expect(outcomes(results)).toEqual({ fulfilled: 10, rejectedCodes: [] });
    expect((await core.inventory.getVariant(a)).variant.stock).toBe(0);
    expect((await core.inventory.getVariant(b)).variant.stock).toBe(0);
  });

  it("two concurrent voids of the same sale give the stock back once", async () => {
    await setupHardwareStore(core);
    const cable = (await core.inventory.createProduct({ name: "Cable", category: "Electricidad", unit: "metro", price: 1, stock: 5 })).variants[0]!.id;
    const { sale } = await core.sales.createSale({ lines: [{ variantId: cable, quantity: 2 }] });

    const results = await Promise.allSettled([core.sales.voidSale({ id: sale.id }, "a"), core.sales.voidSale({ id: sale.id }, "b")]);

    expect(outcomes(results)).toEqual({ fulfilled: 1, rejectedCodes: ["ALREADY_VOIDED"] });
    expect((await core.inventory.getVariant(cable)).variant.stock).toBe(5);
  });
});

describe("concurrent stock changes", () => {
  it("concurrent purchases of the same variant all add up (no lost update)", async () => {
    await setupHardwareStore(core);
    const nails = await core.inventory.createProduct({ name: "Clavo", category: "Herramientas manuales", unit: "caja" });
    const variantId = nails.variants[0]!.id;

    const results = await Promise.allSettled(
      Array.from({ length: 3 }, () => core.inventory.recordPurchase({ lines: [{ variantId, quantity: 2, unitCost: 1 }] })),
    );

    expect(outcomes(results).fulfilled).toBe(3);
    expect((await core.inventory.getVariant(variantId)).variant.stock).toBe(6);
  });

  it("concurrent manual decrements are serialized: the third one of three for a stock of 2 is refused", async () => {
    await setupHardwareStore(core);
    const nails = await core.inventory.createProduct({ name: "Clavo", category: "Herramientas manuales", unit: "caja", stock: 2 });
    const variantId = nails.variants[0]!.id;

    const results = await Promise.allSettled(Array.from({ length: 3 }, () => core.inventory.adjustStock({ variantId, delta: -1 })));

    expect(outcomes(results)).toEqual({ fulfilled: 2, rejectedCodes: ["INSUFFICIENT_STOCK"] });
    expect((await core.inventory.getVariant(variantId)).variant.stock).toBe(0);
  });
});

describe("races on records that must stay unique", () => {
  // ensureSystemCategory es idempotente bajo concurrencia. En un negocio de finanzas personales que acaba de
  // activar ventas, dos primeras ventas de productos distintos (sin lock compartido) crean "Ventas" a la vez.
  // Se fuerza el orden: la venta A queda sin hacer commit mientras la venta B intenta insertar la misma
  // categoría; B espera a A y después reutiliza la fila en vez de chocar con el índice único.
  it("two first sales of a personal business that just enabled sales both succeed", async () => {
    await core.setup.applyTemplate({ type: "personal_finance", locale: "es", currency: "USD", timezone: "America/La_Paz" });
    await core.setup.enableModule("sales");
    await core.setup.createCategory({ module: "inventory", name: "Papelería" });
    const notebook = (await core.inventory.createProduct({ name: "Cuaderno", category: "Papelería", unit: "unidad", price: 3, stock: 5 })).variants[0]!.id;
    const pencil = (await core.inventory.createProduct({ name: "Lápiz", category: "Papelería", unit: "unidad", price: 1, stock: 5 })).variants[0]!.id;

    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let firstDone!: () => void;
    const firstHasInserted = new Promise<void>((resolve) => {
      firstDone = resolve;
    });
    const firstSale = core.db.transaction(async (tx) => {
      await core.sales.createSale({ lines: [{ variantId: notebook, quantity: 1 }] }, tx);
      firstDone();
      await gate;
    });
    // La venta B arranca recién cuando A ya creó "Ventas" (sin confirmar): así B es siempre la que espera.
    await Promise.race([firstHasInserted, firstSale]);
    const secondSale = core.sales.createSale({ lines: [{ variantId: pencil, quantity: 1 }] });

    await waitUntilSomeoneIsBlocked();
    release();
    const results = await Promise.allSettled([firstSale, secondSale]);

    expect(results.map((r) => r.status)).toEqual(["fulfilled", "fulfilled"]);
    expect((await core.setup.listCategories("income")).filter((c) => c.key === "sales")).toHaveLength(1);
    expect(await core.finance.listTransactions()).toHaveLength(2);
  });

  // createProduct comprueba el nombre con un SELECT que no ve la fila sin confirmar de la otra transacción;
  // el índice único products_name_active_uq decide: el INSERT de la segunda espera y se rechaza como DUPLICATE.
  it("two concurrent createProduct calls with the same name: one is DUPLICATE", async () => {
    await setupHardwareStore(core);
    const input = { name: "Martillo", category: "Herramientas manuales", unit: "unidad" };

    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let firstDone!: () => void;
    const firstHasInserted = new Promise<void>((resolve) => {
      firstDone = resolve;
    });
    const first = core.db.transaction(async (tx) => {
      await core.inventory.createProduct(input, tx);
      firstDone();
      await gate;
    });
    // La segunda alta arranca recién cuando la primera ya insertó (sin confirmar): así siempre es la segunda la que espera.
    await Promise.race([firstHasInserted, first]);
    const second = core.inventory.createProduct(input).then(
      () => "created",
      (error: unknown) => error,
    );

    await waitUntilSomeoneIsBlocked();
    release();
    const [, secondOutcome] = await Promise.all([first, second]);

    expect(secondOutcome).toMatchObject({ code: "DUPLICATE" });
    expect(await core.inventory.listProducts()).toHaveLength(1);
  });

  it("two concurrent createProduct calls with the same name in different case: exactly one wins", async () => {
    await setupHardwareStore(core);

    const results = await Promise.allSettled([
      core.inventory.createProduct({ name: "Martillo", category: "Herramientas manuales", unit: "unidad" }),
      core.inventory.createProduct({ name: "MARTILLO", category: "Herramientas manuales", unit: "unidad" }),
    ]);

    expect(outcomes(results)).toEqual({ fulfilled: 1, rejectedCodes: ["DUPLICATE"] });
    expect(await core.inventory.listProducts()).toHaveLength(1);
  });

  it("two concurrent renames to the same name: exactly one wins", async () => {
    await setupHardwareStore(core);
    const a = await core.inventory.createProduct({ name: "Alfa", category: "Herramientas manuales", unit: "unidad" });
    const b = await core.inventory.createProduct({ name: "Beta", category: "Herramientas manuales", unit: "unidad" });

    const results = await Promise.allSettled([
      core.inventory.updateProduct(a.id, { name: "Gamma" }),
      core.inventory.updateProduct(b.id, { name: "Gamma" }),
    ]);

    expect(outcomes(results)).toEqual({ fulfilled: 1, rejectedCodes: ["DUPLICATE"] });
    const names = (await core.inventory.listProducts()).map((p) => p.name);
    expect(names).toHaveLength(2);
    expect(names.filter((n) => n === "Gamma")).toHaveLength(1);
  });

  it("two concurrent category renames to the same name: exactly one wins", async () => {
    await setupHardwareStore(core);
    const a = await core.setup.createCategory({ module: "inventory", name: "Alfa" });
    const b = await core.setup.createCategory({ module: "inventory", name: "Beta" });

    const results = await Promise.allSettled([core.setup.updateCategory(a.id, { name: "Gamma" }), core.setup.updateCategory(b.id, { name: "Gamma" })]);

    expect(outcomes(results)).toEqual({ fulfilled: 1, rejectedCodes: ["DUPLICATE"] });
  });
});

describe("racing bulk price changes", () => {
  it("two +10% changes at the same time both count: 100 ends at 121, not 110", async () => {
    await setupHardwareStore(core);
    const product = await core.inventory.createProduct({ name: "Martillo", category: "Herramientas manuales", unit: "unidad", price: 100, stock: 5 });
    const variantId = product.variants[0]!.id;
    const change = { query: "Martillo", percent: 10 };

    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let firstDone!: () => void;
    const firstHasChanged = new Promise<void>((resolve) => {
      firstDone = resolve;
    });
    const first = core.db.transaction(async (tx) => {
      await core.inventory.applyPriceChange(change, undefined, tx);
      firstDone();
      await gate;
    });
    // El segundo arranca cuando el primero ya cambió el precio (sin confirmar): tiene que esperar y calcular sobre 110.
    await Promise.race([firstHasChanged, first]);
    const second = core.inventory.applyPriceChange(change);

    await waitUntilSomeoneIsBlocked();
    release();
    const results = await Promise.allSettled([first, second]);

    expect(outcomes(results)).toEqual({ fulfilled: 2, rejectedCodes: [] });
    expect((await core.inventory.getVariant(variantId)).variant.price).toBe(121);
  });

  it("two approvals of the same change at the same time: one applies, the other finds the prices changed and does nothing", async () => {
    await setupHardwareStore(core);
    const product = await core.inventory.createProduct({ name: "Martillo", category: "Herramientas manuales", unit: "unidad", price: 100, stock: 5 });
    const variantId = product.variants[0]!.id;
    const change = { query: "Martillo", percent: 10 };
    const approved = (await core.inventory.planPriceChange(change)).lines;

    const results = await Promise.allSettled([core.inventory.applyPriceChange(change, approved), core.inventory.applyPriceChange(change, approved)]);

    expect(outcomes(results)).toEqual({ fulfilled: 1, rejectedCodes: ["STALE"] });
    expect((await core.inventory.getVariant(variantId)).variant.price).toBe(110);
  });
});
