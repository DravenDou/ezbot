import { describe, expect, it } from "vitest";
import { localDateParts } from "../src/index.ts";
import { addDays, daysBetween, displayName } from "../src/modules/insights/service.ts";
import { setupHardwareStore, useCore } from "./helpers.ts";

const core = useCore();
const today = () => localDateParts(new Date(), "America/La_Paz").date;

async function hammer(stock = 10, extra: { price?: number; cost?: number; minStock?: number } = {}) {
  const product = await core.inventory.createProduct({
    name: "Martillo",
    category: "Herramientas manuales",
    unit: "unidad",
    stock,
    price: extra.price ?? 15,
    cost: extra.cost ?? 10,
    minStock: extra.minStock ?? 2,
  });
  return product.variants[0]!.id;
}

describe("date helpers", () => {
  it("addDays and daysBetween work on plain dates across month ends", () => {
    expect(addDays("2026-11-30", 1)).toBe("2026-12-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(daysBetween("2026-12-30", "2027-01-02")).toEqual(["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]);
  });

  it("displayName hides the default variant label", () => {
    expect(displayName("Martillo", "Única")).toBe("Martillo");
    expect(displayName("Hammer", "Default")).toBe("Hammer");
    expect(displayName("Polo", "M · Rojo")).toBe("Polo M · Rojo");
  });
});

describe("insights", () => {
  it("dailySales fills days without sales with zeros", async () => {
    await setupHardwareStore(core);
    const variantId = await hammer();
    await core.sales.createSale({ lines: [{ variantId, quantity: 2 }] });

    const days = await core.insights.dailySales({ from: addDays(today(), -2), to: today() });

    expect(days.map((d) => d.total)).toEqual([0, 0, 30]);
    expect(days.at(-1)).toMatchObject({ day: today(), count: 1 });
  });

  it("grossProfit uses the variant cost and leaves voided sales out", async () => {
    await setupHardwareStore(core);
    const variantId = await hammer(10, { price: 15, cost: 10 });
    await core.sales.createSale({ lines: [{ variantId, quantity: 2 }] });
    const { sale } = await core.sales.createSale({ lines: [{ variantId, quantity: 1 }] });
    await core.sales.voidSale({ id: sale.id }, "error");

    const profit = await core.insights.grossProfit({ from: today(), to: today() });

    expect(profit).toEqual({ revenue: 30, profit: 10, margin: 0.3333, coverage: 1 });
  });

  it("stockForecast flags what is below the minimum and estimates the days left", async () => {
    await setupHardwareStore(core);
    const variantId = await hammer(10, { minStock: 2 });
    await core.inventory.createProduct({ name: "Clavos", category: "Herramientas manuales", unit: "caja", stock: 100, price: 3, minStock: 5 });
    await core.sales.createSale({ lines: [{ variantId, quantity: 8 }] });

    const forecast = await core.insights.stockForecast({ days: 14, horizon: 7 });

    expect(forecast).toHaveLength(1);
    expect(forecast[0]).toMatchObject({ variantId, name: "Martillo", stock: 2, belowMin: true });
    expect(forecast[0]!.daysLeft).toBeCloseTo(2 / (8 / 14), 1);
  });

  it("costChanges reports a cost increase with a price that keeps the margin", async () => {
    await setupHardwareStore(core);
    const variantId = await hammer(0, { price: 15, cost: 10 });
    await core.inventory.recordPurchase({ occurredOn: addDays(today(), -3), lines: [{ variantId, quantity: 5, unitCost: 10 }] });
    await core.inventory.recordPurchase({ occurredOn: today(), lines: [{ variantId, quantity: 5, unitCost: 12 }] });

    const changes = await core.insights.costChanges({ days: 14 });

    expect(changes).toEqual([
      expect.objectContaining({ variantId, previousCost: 10, newCost: 12, changePct: 0.2, price: 15, suggestedPrice: 18 }),
    ]);
  });

  it("quickSaleProducts puts the best sellers first and skips products without stock or price", async () => {
    await setupHardwareStore(core);
    const slow = await hammer(10);
    const fast = (await core.inventory.createProduct({ name: "Clavos", category: "Herramientas manuales", unit: "caja", stock: 50, price: 3 })).variants[0]!.id;
    await core.inventory.createProduct({ name: "Agotado", category: "Herramientas manuales", unit: "unidad", stock: 0, price: 5 });
    await core.inventory.createProduct({ name: "Sin precio", category: "Herramientas manuales", unit: "unidad", stock: 5 });
    await core.sales.createSale({ lines: [{ variantId: fast, quantity: 20 }] });
    await core.sales.createSale({ lines: [{ variantId: slow, quantity: 1 }] });

    const products = await core.insights.quickSaleProducts(12);

    expect(products.map((p) => p.name)).toEqual(["Clavos", "Martillo"]);
  });
});
