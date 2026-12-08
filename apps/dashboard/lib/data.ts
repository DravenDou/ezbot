import { localDateParts } from "@eveproy/core";
import { core } from "./core.ts";
import { addDays, daysBetween } from "./format.ts";

export type Overview = Awaited<ReturnType<typeof loadOverview>>;

/** Todo lo que muestra la página principal, en una pasada (lecturas en paralelo). */
export async function loadOverview() {
  const c = core();
  const snapshot = await c.setup.getSnapshot();
  const recent = await c.activity.listRecent({ limit: 40 });
  if (!snapshot) return { configured: false as const, recent };

  const { business } = snapshot;
  const has = (m: string) => business.modules.includes(m as never);
  const today = localDateParts(new Date(), business.timezone).date;
  const from14 = addDays(today, -13);
  const monthStart = `${today.slice(0, 7)}-01`;

  const [salesToday, sales14, salesMonth, finance, inventory, lowStock] = await Promise.all([
    has("sales") ? c.sales.report({ from: today, to: today }) : null,
    has("sales") ? c.sales.report({ from: from14, to: today }) : null,
    has("sales") ? c.sales.report({ from: monthStart, to: today }) : null,
    has("finance") ? c.finance.summary({ from: monthStart, to: today }) : null,
    has("inventory") ? c.inventory.summary() : null,
    has("inventory") ? c.inventory.lowStock() : null,
  ]);

  const salesByDay = sales14
    ? daysBetween(from14, today).map((day) => {
        const hit = sales14.byDay.find((d) => d.day === day);
        return { day, total: hit?.total ?? 0, count: hit?.count ?? 0 };
      })
    : null;
  const financeByDay = finance
    ? daysBetween(monthStart, today).map((day) => {
        const hit = finance.byDay.find((d) => d.day === day);
        return { day, income: hit?.income ?? 0, expense: hit?.expense ?? 0 };
      })
    : null;

  return {
    configured: true as const,
    business,
    today,
    recent,
    salesToday,
    salesByDay,
    topProducts: salesMonth?.topProducts ?? null,
    finance,
    financeByDay,
    inventory,
    lowStock,
  };
}

export async function loadInventory() {
  const c = core();
  const snapshot = await c.setup.getSnapshot();
  if (!snapshot || !snapshot.business.modules.includes("inventory")) return null;
  const products = await c.inventory.listProducts();
  return {
    business: snapshot.business,
    categories: snapshot.categories.filter((cat) => cat.module === "inventory"),
    productFields: snapshot.fields.filter((f) => f.entity === "product"),
    variantFields: snapshot.fields.filter((f) => f.entity === "variant"),
    products,
  };
}

export async function loadLocale() {
  const business = await core().setup.getBusiness();
  return business?.locale ?? (process.env.DEFAULT_LOCALE === "en" ? "en" : "es");
}
