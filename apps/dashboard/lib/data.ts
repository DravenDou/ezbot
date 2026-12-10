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
  const { date: today, hour } = localDateParts(new Date(), business.timezone);
  const yesterday = addDays(today, -1);
  const from60 = addDays(today, -59);
  const monthStart = `${today.slice(0, 7)}-01`;
  const sales = has("sales");
  const inventory = has("inventory");

  const [salesToday, salesMonth, hoursToday, hoursYesterday, profitToday, days60, payments, heatmap, finance, stock, forecast] = await Promise.all([
    sales ? c.sales.report({ from: today, to: today }) : null,
    sales ? c.sales.report({ from: monthStart, to: today }) : null,
    sales ? c.insights.hourlySales(today) : null,
    sales ? c.insights.hourlySales(yesterday) : null,
    sales ? c.insights.grossProfit({ from: today, to: today }) : null,
    sales ? c.insights.dailySales({ from: from60, to: today }) : null,
    sales ? c.insights.paymentMix({ from: monthStart, to: today }) : null,
    sales ? c.insights.salesHeatmap(28) : null,
    has("finance") ? c.finance.summary({ from: monthStart, to: today }) : null,
    inventory ? c.inventory.summary() : null,
    inventory ? c.insights.stockForecast({ horizon: 7 }) : null,
  ]);
  // Solo los pendientes del negocio: los personales del dueño se quedan en el chat.
  const agenda = await c.assistant.agenda({ scope: "business" });

  // Ayer hasta la misma hora: la comparación justa a media jornada.
  const yesterdaySoFar = hoursYesterday ? hoursYesterday.slice(0, hour + 1).reduce((a, b) => a + b, 0) : 0;
  const daily = days60 ? daysBetween(from60, today).map((day) => days60.find((d) => d.day === day) ?? { day, total: 0, count: 0 }) : null;
  const financeByDay = finance
    ? daysBetween(monthStart, today).map((day) => {
        const hit = finance.byDay.find((d) => d.day === day);
        return { day, income: hit?.income ?? 0, expense: hit?.expense ?? 0 };
      })
    : null;
  // Los colores de los medios de pago siguen el orden configurado, no el ranking (no cambian de un día a otro).
  const methodOrder = business.paymentMethods ?? [];
  const paymentMix = payments
    ? payments
        .map((p) => ({ ...p, slot: p.method && methodOrder.includes(p.method) ? methodOrder.indexOf(p.method) : methodOrder.length }))
        .sort((a, b) => b.total - a.total)
    : null;

  return {
    configured: true as const,
    business,
    today,
    hour,
    recent,
    salesToday: salesToday ? { total: salesToday.total, count: salesToday.count, averageTicket: salesToday.averageTicket } : null,
    yesterdaySoFar,
    hoursToday,
    hoursYesterday,
    profitToday: profitToday && profitToday.coverage > 0 ? profitToday.profit : null,
    daily,
    topProducts: salesMonth?.topProducts ?? null,
    paymentMix,
    heatmap,
    finance,
    financeByDay,
    inventory: stock,
    forecast,
    agenda,
  };
}

export async function loadInventory() {
  const c = core();
  const snapshot = await c.setup.getSnapshot();
  if (!snapshot || !snapshot.business.modules.includes("inventory")) return null;
  const [products, forecast, summary] = await Promise.all([
    c.inventory.listProducts(),
    snapshot.business.modules.includes("sales") ? c.insights.stockForecast({ horizon: 14 }) : Promise.resolve([]),
    c.inventory.summary(),
  ]);
  return {
    business: snapshot.business,
    categories: snapshot.categories.filter((cat) => cat.module === "inventory"),
    productFields: snapshot.fields.filter((f) => f.entity === "product"),
    variantFields: snapshot.fields.filter((f) => f.entity === "variant"),
    products,
    summary,
    daysLeft: Object.fromEntries(forecast.filter((f) => f.daysLeft !== null).map((f) => [f.variantId, f.daysLeft as number])),
  };
}

export async function loadLocale() {
  const business = await core().setup.getBusiness();
  return business?.locale ?? (process.env.DEFAULT_LOCALE === "en" ? "en" : "es");
}
