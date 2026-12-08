import { describe, expect, it } from "vitest";
import { DomainError } from "../src/index.ts";
import { setupClothingStore, setupHardwareStore, useCore } from "./helpers.ts";

const core = useCore();

describe("flujo completo de una ferretería", () => {
  it("configura, carga una factura, vende, bloquea por stock y anula", async () => {
    const config = await setupHardwareStore(core);
    expect(config.modules).toEqual(["inventory", "sales", "finance"]);
    expect(config.currency).toBe("USD");

    const martillo = await core.inventory.createProduct({
      name: "Martillo de uña 16 oz",
      category: "Herramientas manuales",
      unit: "unidad",
      attributes: { Marca: "Truper", material: "Acero" },
      price: 12.5,
    });
    expect(martillo.attributes).toEqual({ brand: "Truper", material: "acero" });
    const variantId = martillo.variants[0]!.id;

    const purchase = await core.inventory.recordPurchase({
      supplier: "Distribuidora Andina",
      paymentMethod: "efectivo",
      lines: [{ variantId, quantity: 6, unitCost: 7 }],
    });
    expect(purchase.total).toBe(42);

    const { sale, lowStock } = await core.sales.createSale({ lines: [{ variantId, quantity: 4 }], paymentMethod: "Tarjeta" });
    expect(sale.total).toBe(50);
    expect(sale.paymentMethod).toBe("Tarjeta");
    // Mínimo de "Herramientas manuales" = 3 y quedan 2.
    expect(lowStock.map((l) => l.stock)).toEqual([2]);

    await expect(core.sales.createSale({ lines: [{ variantId, quantity: 5 }] })).rejects.toMatchObject({ code: "INSUFFICIENT_STOCK" });

    const summary = await core.finance.summary();
    expect(summary.income).toBe(50);
    expect(summary.expense).toBe(42);

    await core.sales.voidSale({ last: true }, "error de carga");
    const after = await core.inventory.getProduct(martillo.id);
    expect(after.variants[0]!.stock).toBe(6);
    expect((await core.finance.summary()).income).toBe(0);

    const feed = await core.activity.listRecent();
    expect(feed.map((f) => f.type)).toContain("sale.voided");
    expect(feed.map((f) => f.type)).toContain("stock.low");
  });

  it("encuentra productos con búsqueda aproximada", async () => {
    await setupHardwareStore(core);
    await core.inventory.createProduct({ name: "Látex blanco", category: "paint", unit: "unidad", variants: [{ options: { size: "4 L" } }] });
    const found = await core.inventory.searchProducts("vendí 2 latex blanco de 4 litros");
    expect(found[0]?.name).toBe("Látex blanco");
  });
});

describe("ropa con variantes", () => {
  it("valida tallas por categoría y agrega campos nuevos", async () => {
    await setupClothingStore(core);
    const polera = await core.inventory.createProduct({
      name: "Camiseta básica",
      category: "Camisetas",
      unit: "unidad",
      price: 10,
      variants: [
        { options: { talla: "m", color: "negro" }, stock: 5 },
        { options: { size: "L", color: "blanco" }, stock: 2 },
      ],
    });
    expect(polera.variants.map((v) => v.label)).toEqual(["M / negro", "L / blanco"]);

    await expect(
      core.inventory.createProduct({ name: "Jean", category: "Pantalones y jeans", unit: "unidad", variants: [{ options: { size: "M" } }] }),
    ).rejects.toBeInstanceOf(DomainError);

    const field = await core.setup.addField({ entity: "product", label: "Proveedor", type: "text" });
    expect(field.key).toBe("proveedor");
    const updated = await core.inventory.updateProduct(polera.id, { attributes: { proveedor: "Textiles SA" } });
    expect(updated.attributes.proveedor).toBe("Textiles SA");
  });
});
