import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { DomainError, type Core } from "../src/index.ts";
import { setupClothingStore, setupHardwareStore, useCore } from "./helpers.ts";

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

async function latestActivityId(): Promise<number> {
  return (await core.activity.listRecent({ limit: 1 }))[0]?.id ?? 0;
}

async function activitySince(id: number, c: Core = core) {
  return (await c.activity.listRecent({ limit: 500 })).filter((e) => e.id > id);
}

describe("createProduct", () => {
  it("rejects a duplicate product name, ignoring case", async () => {
    await setupHardwareStore(core);
    await core.inventory.createProduct({ name: "Martillo", category: "Herramientas manuales", unit: "unidad" });

    const error = await captureError(core.inventory.createProduct({ name: "MARTILLO", category: "Herramientas manuales", unit: "unidad" }));

    expect(error.code).toBe("DUPLICATE");
    expect(error.details.productId).toEqual(expect.any(String));
  });

  it("adds an unknown unit to the business units and reuses an existing one ignoring case", async () => {
    await setupHardwareStore(core);

    const first = await core.inventory.createProduct({ name: "Pegamento", category: "Adhesivos y selladores", unit: "docena" });
    expect(first.unit).toBe("docena");
    expect((await core.setup.requireBusiness()).units).toContain("docena");

    const second = await core.inventory.createProduct({ name: "Sellador", category: "Adhesivos y selladores", unit: "DOCENA" });
    expect(second.unit).toBe("docena");
    expect((await core.setup.requireBusiness()).units.filter((u) => u.toLowerCase() === "docena")).toHaveLength(1);
  });

  it("top-level price, cost, minStock and stock become the defaults of the single variant", async () => {
    await setupHardwareStore(core);

    const product = await core.inventory.createProduct({
      name: "Clavo",
      category: "Herramientas manuales",
      unit: "caja",
      price: 5,
      cost: 3,
      minStock: 4,
      stock: 10,
    });

    expect(product.variants).toHaveLength(1);
    expect(product.variants[0]).toMatchObject({ label: "Única", price: 5, cost: 3, ownMinStock: 4, minStock: 4, stock: 10, isLow: false });
  });

  it("variant-level values override the top-level defaults", async () => {
    await setupHardwareStore(core);

    const product = await core.inventory.createProduct({
      name: "Tornillo autorroscante",
      category: "Tornillería y fijaciones",
      unit: "caja",
      price: 2,
      cost: 1,
      variants: [{ options: { size: '1"' } }, { options: { size: '2"' }, price: 3, stock: 4 }],
    });

    const byLabel = Object.fromEntries(product.variants.map((v) => [v.label, v]));
    expect(byLabel['1"']).toMatchObject({ price: 2, cost: 1, stock: 0 });
    expect(byLabel['2"']).toMatchObject({ price: 3, cost: 1, stock: 4 });
  });

  it("an unknown category is NOT_FOUND and a module that is not active is MODULE_INACTIVE", async () => {
    await setupHardwareStore(core);
    await expect(core.inventory.createProduct({ name: "Algo", category: "No existe", unit: "unidad" })).rejects.toMatchObject({ code: "NOT_FOUND" });

    await core.setup.disableModule("inventory");
    await expect(core.inventory.createProduct({ name: "Otro", category: "Electricidad", unit: "unidad" })).rejects.toMatchObject({
      code: "MODULE_INACTIVE",
    });
  });
});

describe("updateProduct", () => {
  it("renaming to the name of another active product is DUPLICATE (ignoring case); renaming to its own name in another case is fine", async () => {
    await setupHardwareStore(core);
    const hammer = await core.inventory.createProduct({ name: "Martillo", category: "Herramientas manuales", unit: "unidad" });
    await core.inventory.createProduct({ name: "Cable", category: "Electricidad", unit: "metro" });

    await expect(core.inventory.updateProduct(hammer.id, { name: "CABLE" })).rejects.toMatchObject({ code: "DUPLICATE" });
    await expect(core.inventory.updateProduct(hammer.id, { name: "   " })).rejects.toMatchObject({ code: "VALIDATION" });
    expect((await core.inventory.updateProduct(hammer.id, { name: "MARTILLO" })).name).toBe("MARTILLO");
  });
});

describe("addVariants", () => {
  it("replaces the empty single variant when it has zero stock", async () => {
    await setupHardwareStore(core);
    const pipe = await core.inventory.createProduct({ name: "Tubo PVC", category: "Plomería", unit: "unidad" });

    const after = await core.inventory.addVariants(pipe.id, [{ options: { size: '1/2"' } }, { options: { size: '3/4"' } }]);

    expect(after.variants.map((v) => v.label).sort()).toEqual(['1/2"', '3/4"']);
  });

  it("keeps the single variant when it still has stock", async () => {
    await setupHardwareStore(core);
    const pipe = await core.inventory.createProduct({ name: "Tubo PVC", category: "Plomería", unit: "unidad", stock: 5 });

    const after = await core.inventory.addVariants(pipe.id, [{ options: { size: '1/2"' } }, { options: { size: '3/4"' } }]);

    expect(after.variants.map((v) => v.label).sort()).toEqual(['1/2"', '3/4"', "Única"].sort());
    expect(after.totalStock).toBe(5);
  });

  // Una variante única agotada por ventas tiene historial: borrarla arrasaría stock_movements (ON DELETE CASCADE).
  it("does not replace a single variant that was sold out (it has sales history)", async () => {
    await setupHardwareStore(core);
    const pipe = await core.inventory.createProduct({ name: "Tubo PVC", category: "Plomería", unit: "unidad", price: 2, stock: 1 });
    await core.sales.createSale({ lines: [{ variantId: pipe.variants[0]!.id, quantity: 1 }] });

    const after = await core.inventory.addVariants(pipe.id, [{ options: { size: '1/2"' } }]);

    expect(after.variants.map((v) => v.label).sort()).toEqual(['1/2"', "Única"].sort());
    // El historial de la variante agotada sigue ahí (compra inicial + venta).
    const sold = after.variants.find((v) => v.label === "Única")!;
    const history = await core.db.execute(sql`select count(*)::int as n from inventory.stock_movements where variant_id = ${sold.id}`);
    expect((history.rows[0] as { n: number }).n).toBe(2);
  });

  it("does not replace a single variant that had a purchase voided (it has stock history)", async () => {
    await setupHardwareStore(core);
    const pipe = await core.inventory.createProduct({ name: "Tubo PVC", category: "Plomería", unit: "unidad" });
    const purchase = await core.inventory.recordPurchase({ lines: [{ variantId: pipe.variants[0]!.id, quantity: 4, unitCost: 1 }] });
    await core.inventory.voidPurchase(purchase.id, "error");

    const after = await core.inventory.addVariants(pipe.id, [{ options: { size: '1/2"' } }]);

    expect(after.variants.map((v) => v.label).sort()).toEqual(['1/2"', "Única"].sort());
  });

  it("top-level stock, price and cost are the defaults of each variant without its own", async () => {
    await setupClothingStore(core);
    const product = await core.inventory.createProduct({
      name: "Jean slim",
      category: "Pantalones y jeans",
      unit: "unidad",
      stock: 10,
      price: 45,
      cost: 20,
      variants: [{ options: { size: "30" } }, { options: { size: "32" }, stock: 4, price: 50 }],
    });
    expect(product.variants.map((v) => [v.options.size, v.stock, v.price, v.cost])).toEqual([
      ["30", 10, 45, 20],
      ["32", 4, 50, 20],
    ]);
  });

  it("variants come back in the order they were created, even when created in the same transaction", async () => {
    await setupClothingStore(core);
    const sizes = ["XS", "S", "M", "L", "XL", "XXL"];
    const product = await core.inventory.createProduct({
      name: "Camiseta básica",
      category: "Camisetas",
      unit: "unidad",
      variants: sizes.map((size) => ({ options: { size, color: "negro" } })),
    });
    expect(product.variants.map((v) => v.options.size)).toEqual(sizes);

    // El orden no puede depender del plan de Postgres: con index scan simple la consulta recorre el índice
    // (product_id, lower(label)), que entrega las variantes por etiqueta y no por alta (flakiness original).
    const viaIndex = await core.db.transaction(async (tx) => {
      await tx.execute(sql`set local enable_seqscan = off`);
      await tx.execute(sql`set local enable_bitmapscan = off`);
      return core.inventory.getProduct(product.id, tx);
    });
    expect(viaIndex.variants.map((v) => v.options.size)).toEqual(sizes);

    const more = await core.inventory.addVariants(product.id, [{ options: { size: "S", color: "blanco" } }, { options: { size: "M", color: "blanco" } }]);
    expect(more.variants.map((v) => v.label)).toEqual([...sizes.map((s) => `${s} / negro`), "S / blanco", "M / blanco"]);
    expect((await core.inventory.getProduct(product.id)).variants.map((v) => v.id)).toEqual(more.variants.map((v) => v.id));
  });
});

describe("adjustStock", () => {
  it("adjusts by delta and by setTo", async () => {
    await setupHardwareStore(core);
    const hammer = await core.inventory.createProduct({ name: "Martillo", category: "Herramientas manuales", unit: "unidad", stock: 10 });
    const variantId = hammer.variants[0]!.id;

    const down = await core.inventory.adjustStock({ variantId, delta: -3, reason: "merma" });
    expect(down.variant.stock).toBe(7);
    expect(down.product.totalStock).toBe(7);

    const up = await core.inventory.adjustStock({ variantId, setTo: 20 });
    expect(up.variant.stock).toBe(20);
    expect(up.lowStock).toEqual([]);
  });

  it("giving both or neither of delta and setTo is VALIDATION", async () => {
    await setupHardwareStore(core);
    const hammer = await core.inventory.createProduct({ name: "Martillo", category: "Herramientas manuales", unit: "unidad", stock: 1 });
    const variantId = hammer.variants[0]!.id;

    await expect(core.inventory.adjustStock({ variantId })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(core.inventory.adjustStock({ variantId, delta: 1, setTo: 2 })).rejects.toMatchObject({ code: "VALIDATION" });
  });

  it("going below zero is INSUFFICIENT_STOCK and leaves the stock unchanged", async () => {
    await setupHardwareStore(core);
    const hammer = await core.inventory.createProduct({ name: "Martillo", category: "Herramientas manuales", unit: "unidad", stock: 2 });
    const variantId = hammer.variants[0]!.id;

    const error = await captureError(core.inventory.adjustStock({ variantId, delta: -3 }));

    expect(error.code).toBe("INSUFFICIENT_STOCK");
    expect(error.details).toMatchObject({ available: 2, requested: 3 });
    expect((await core.inventory.getVariant(variantId)).variant.stock).toBe(2);
  });

  it("stock.low fires once per fall below the minimum, and again after a restock above the minimum and a new fall", async () => {
    await setupHardwareStore(core);
    // Herramientas manuales tiene mínimo 3 por defecto.
    const hammer = await core.inventory.createProduct({ name: "Martillo", category: "Herramientas manuales", unit: "unidad", stock: 6 });
    const variantId = hammer.variants[0]!.id;
    const mark = await latestActivityId();

    const first = await core.inventory.adjustStock({ variantId, delta: -3 });
    expect(first.lowStock).toHaveLength(1);
    expect(first.lowStock[0]).toMatchObject({ stock: 3, minStock: 3 });

    const second = await core.inventory.adjustStock({ variantId, delta: -1 });
    // Sigue bajo, así que aparece en la respuesta, pero el evento ya se emitió.
    expect(second.lowStock).toHaveLength(1);

    await core.inventory.adjustStock({ variantId, delta: 5 });
    await core.inventory.adjustStock({ variantId, delta: -5 });

    const lowEvents = (await activitySince(mark)).filter((e) => e.type === "stock.low").sort((a, b) => a.id - b.id);
    expect(lowEvents.map((e) => e.data.stock)).toEqual([3, 2]);
  });

  it("updateVariant with minStock null falls back to the category default", async () => {
    await setupHardwareStore(core);
    const hammer = await core.inventory.createProduct({ name: "Martillo", category: "Herramientas manuales", unit: "unidad", stock: 6 });
    const variantId = hammer.variants[0]!.id;

    const own = await core.inventory.updateVariant(variantId, { minStock: 8 });
    expect(own.variants[0]).toMatchObject({ ownMinStock: 8, minStock: 8, isLow: true });

    const fallback = await core.inventory.updateVariant(variantId, { minStock: null });
    expect(fallback.variants[0]).toMatchObject({ ownMinStock: null, minStock: 3, isLow: false });
  });
});

describe("recordPurchase and voidPurchase", () => {
  it("adds stock and sets the variant cost from the purchase line", async () => {
    await setupHardwareStore(core);
    const nails = await core.inventory.createProduct({ name: "Clavo", category: "Herramientas manuales", unit: "caja" });
    const variantId = nails.variants[0]!.id;

    const purchase = await core.inventory.recordPurchase({
      supplier: "Ferretera Central",
      paymentMethod: "efectivo",
      lines: [{ variantId, quantity: 10, unitCost: 1.5 }],
    });

    expect(purchase.total).toBe(15);
    expect(purchase.status).toBe("active");
    expect(purchase.lines[0]).toMatchObject({ variantId, quantity: 10, unitCost: 1.5, lineTotal: 15 });
    expect((await core.inventory.getVariant(variantId)).variant).toMatchObject({ stock: 10, cost: 1.5 });

    await core.inventory.recordPurchase({ lines: [{ variantId, quantity: 5, unitCost: 2 }] });
    expect((await core.inventory.getVariant(variantId)).variant).toMatchObject({ stock: 15, cost: 2 });
  });

  it("validates purchase lines: none, zero quantity, negative cost and unknown variant", async () => {
    await setupHardwareStore(core);
    const nails = await core.inventory.createProduct({ name: "Clavo", category: "Herramientas manuales", unit: "caja" });
    const variantId = nails.variants[0]!.id;

    await expect(core.inventory.recordPurchase({ lines: [] })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(core.inventory.recordPurchase({ lines: [{ variantId, quantity: 0, unitCost: 1 }] })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(core.inventory.recordPurchase({ lines: [{ variantId, quantity: 1, unitCost: -1 }] })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(core.inventory.recordPurchase({ lines: [{ variantId: randomUUID(), quantity: 1, unitCost: 1 }] })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    expect((await core.inventory.listPurchases()).length).toBe(0);
  });

  it("voidPurchase takes the stock back and marks the purchase voided; a second void is ALREADY_VOIDED", async () => {
    await setupHardwareStore(core);
    const nails = await core.inventory.createProduct({ name: "Clavo", category: "Herramientas manuales", unit: "caja" });
    const variantId = nails.variants[0]!.id;
    const purchase = await core.inventory.recordPurchase({ lines: [{ variantId, quantity: 10, unitCost: 1 }] });

    const voided = await core.inventory.voidPurchase(purchase.id, "factura duplicada");

    expect(voided.status).toBe("voided");
    expect((await core.inventory.getVariant(variantId)).variant.stock).toBe(0);
    await expect(core.inventory.voidPurchase(purchase.id, null)).rejects.toMatchObject({ code: "ALREADY_VOIDED" });
  });

  it("voiding a purchase whose stock was already sold is INSUFFICIENT_STOCK and changes nothing", async () => {
    await setupHardwareStore(core);
    const nails = await core.inventory.createProduct({ name: "Clavo", category: "Herramientas manuales", unit: "caja", price: 2 });
    const variantId = nails.variants[0]!.id;
    const purchase = await core.inventory.recordPurchase({ lines: [{ variantId, quantity: 6, unitCost: 1 }] });
    await core.sales.createSale({ lines: [{ variantId, quantity: 4 }] });

    const error = await captureError(core.inventory.voidPurchase(purchase.id, "error"));

    expect(error.code).toBe("INSUFFICIENT_STOCK");
    expect(error.details).toMatchObject({ available: 2, requested: 6 });
    expect((await core.inventory.getVariant(variantId)).variant.stock).toBe(2);
    expect((await core.inventory.getPurchase(purchase.id)).status).toBe("active");
  });

  // El stock se comprueba acumulado por variante: con dos líneas (+3, +3) y 5 en stock, cada línea por
  // separado cabría (5-3 >= 0) pero el total (5-6) no. Debe ser INSUFFICIENT_STOCK, no el CHECK de Postgres.
  it("voiding a purchase with two lines of the same variant checks the cumulative stock", async () => {
    await setupHardwareStore(core);
    const nails = await core.inventory.createProduct({ name: "Clavo", category: "Herramientas manuales", unit: "caja", price: 2 });
    const variantId = nails.variants[0]!.id;
    const purchase = await core.inventory.recordPurchase({
      lines: [
        { variantId, quantity: 3, unitCost: 1 },
        { variantId, quantity: 3, unitCost: 1 },
      ],
    });
    await core.sales.createSale({ lines: [{ variantId, quantity: 1 }] });
    expect((await core.inventory.getVariant(variantId)).variant.stock).toBe(5);

    const error = await captureError(core.inventory.voidPurchase(purchase.id, "error"));

    expect(error.code).toBe("INSUFFICIENT_STOCK");
    expect(error.details.shortages).toEqual([expect.objectContaining({ productName: "Clavo", variantId, available: 5, requested: 6, unit: "caja" })]);
    // Nada cambió: sigue activa y con su stock.
    expect((await core.inventory.getVariant(variantId)).variant.stock).toBe(5);
    expect((await core.inventory.getPurchase(purchase.id)).status).toBe("active");
  });

  it("voiding a purchase with two lines of the same variant works when the whole stock is still there", async () => {
    await setupHardwareStore(core);
    const nails = await core.inventory.createProduct({ name: "Clavo", category: "Herramientas manuales", unit: "caja" });
    const variantId = nails.variants[0]!.id;
    const purchase = await core.inventory.recordPurchase({
      lines: [
        { variantId, quantity: 3, unitCost: 1 },
        { variantId, quantity: 3, unitCost: 1 },
      ],
    });

    await core.inventory.voidPurchase(purchase.id, "error");

    expect((await core.inventory.getVariant(variantId)).variant.stock).toBe(0);
  });

  it("quantities, costs and prices are validated after rounding, and absurdly large values are VALIDATION", async () => {
    await setupHardwareStore(core);
    const nails = await core.inventory.createProduct({ name: "Clavo", category: "Herramientas manuales", unit: "caja", price: 2, stock: 5 });
    const variantId = nails.variants[0]!.id;

    // 0.0004 se guardaría como 0.000: no es una cantidad.
    await expect(core.inventory.recordPurchase({ lines: [{ variantId, quantity: 0.0004, unitCost: 1 }] })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(core.sales.createSale({ lines: [{ variantId, quantity: 0.0004 }] })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(core.inventory.recordPurchase({ lines: [{ variantId, quantity: 1, unitCost: Number.NaN }] })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(core.inventory.recordPurchase({ lines: [{ variantId, quantity: 1, unitCost: 1e15 }] })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(core.inventory.updateVariant(variantId, { price: 1e15 })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(core.inventory.adjustStock({ variantId, delta: Number.POSITIVE_INFINITY })).rejects.toMatchObject({ code: "VALIDATION" });
    expect((await core.inventory.getVariant(variantId)).variant.stock).toBe(5);
  });
});

describe("searchProducts", () => {
  it("finds a long name from a short query with a typo inside it", async () => {
    await setupHardwareStore(core);
    await core.inventory.createProduct({ name: "Martillo de uña", category: "Herramientas manuales", unit: "unidad" });
    await core.inventory.createProduct({ name: "Taladro percutor 650 W", category: "Herramientas eléctricas", unit: "unidad" });

    const found = await core.inventory.searchProducts("martiyo");

    expect(found[0]?.name).toBe("Martillo de uña");
    expect(found.map((p) => p.name)).not.toContain("Taladro percutor 650 W");
  });

  it("finds a product named inside a long phrase, and treats % and _ in the query literally", async () => {
    await setupHardwareStore(core);
    await core.inventory.createProduct({ name: "Látex blanco", category: "Pinturas y accesorios", unit: "unidad" });
    await core.inventory.createProduct({ name: "Cable THW #12", category: "Electricidad", unit: "metro" });

    expect((await core.inventory.searchProducts("vendí 2 latex blanco de 4 litros"))[0]?.name).toBe("Látex blanco");
    expect(await core.inventory.searchProducts("100%_xyz")).toEqual([]);
  });

  it("tolerates typos and missing accents", async () => {
    await setupHardwareStore(core);
    await core.inventory.createProduct({ name: "Látex blanco", category: "Pinturas y accesorios", unit: "unidad" });
    await core.inventory.createProduct({ name: "Martillo de uña 16 oz", category: "Herramientas manuales", unit: "unidad" });
    await core.inventory.createProduct({ name: "Taladro percutor 650 W", category: "Herramientas eléctricas", unit: "unidad" });

    expect((await core.inventory.searchProducts("latex blanco"))[0]?.name).toBe("Látex blanco");
    expect((await core.inventory.searchProducts("martilo de una 16 oz"))[0]?.name).toBe("Martillo de uña 16 oz");
    expect((await core.inventory.searchProducts("tladro percutro"))[0]?.name).toBe("Taladro percutor 650 W");
    expect(await core.inventory.searchProducts("   ")).toEqual([]);
  });
});

describe("summary and low stock", () => {
  it("summary() reports product and variant counts, units, and values at cost and at price", async () => {
    await setupHardwareStore(core);
    await core.inventory.createProduct({
      name: "Martillo",
      category: "Herramientas manuales",
      unit: "unidad",
      price: 12.5,
      cost: 7,
      stock: 6,
    });
    await core.inventory.createProduct({
      name: "Cemento",
      category: "Construcción",
      unit: "bolsa",
      price: 10,
      cost: 6,
      stock: 2,
    });

    const summary = await core.inventory.summary();

    expect(summary).toEqual({
      productCount: 2,
      variantCount: 2,
      totalUnits: 8,
      valueAtCost: 54, // 6 * 7 + 2 * 6
      valueAtPrice: 95, // 6 * 12.5 + 2 * 10
      lowStockCount: 1,
    });
  });

  it("lowStock() lists only variants at or below their minimum", async () => {
    await setupHardwareStore(core);
    await core.inventory.createProduct({ name: "Martillo", category: "Herramientas manuales", unit: "unidad", stock: 6 });
    const cement = await core.inventory.createProduct({ name: "Cemento", category: "Construcción", unit: "bolsa", stock: 2 });

    const low = await core.inventory.lowStock();

    expect(low).toHaveLength(1);
    expect(low[0]).toMatchObject({ productName: "Cemento", variantId: cement.variants[0]!.id, stock: 2, minStock: 10, unit: "bolsa" });
  });

  it("updateProduct changes the name and the category", async () => {
    await setupHardwareStore(core);
    const product = await core.inventory.createProduct({ name: "Cable", category: "Electricidad", unit: "metro" });

    const updated = await core.inventory.updateProduct(product.id, { name: "Cable THW #12", category: "Plomería" });

    expect(updated).toMatchObject({ name: "Cable THW #12", category: { name: "Plomería" } });
  });
});
