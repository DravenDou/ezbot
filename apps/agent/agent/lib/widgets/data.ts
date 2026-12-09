import { addDays, displayName, localDateParts, moneyFormat } from "@eveproy/core";
import { core } from "../core.ts";

/**
 * Estado (chat_data) de cada widget: JSON compacto de 1024 bytes como máximo. Claves de una letra:
 *   l idioma (BCP 47), c símbolo de moneda, d fecha local, s total, … (cada builder documenta las suyas).
 */
const MAX_STATE_BYTES = 1024;

// El formato de dinero vive en core: el chat, los widgets y el dashboard muestran lo mismo.
export { formatMoney, moneyFormat } from "@eveproy/core";

function short(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

const round0 = (n: number) => Math.round(n);

/** Serializa el estado y verifica el límite de Telegram. */
export function encodeState(state: Record<string, unknown>): string {
  const json = JSON.stringify(state);
  if (Buffer.byteLength(json) > MAX_STATE_BYTES) throw new Error(`widget state too large (${Buffer.byteLength(json)} bytes)`);
  return json;
}

async function business() {
  const config = await core().setup.requireBusiness();
  const { date, hour } = localDateParts(new Date(), config.timezone);
  const time = new Intl.DateTimeFormat("en-GB", { timeZone: config.timezone, hour: "2-digit", minute: "2-digit" }).format(new Date());
  return { config, today: date, hour, time };
}

/** Panel "Hoy". {l,c,d,s total,q ventas,g ganancia,y ayer,h por hora,k por reponer,u hora,o hora actual} */
export async function panelState() {
  const c = core();
  const { config, today, hour, time } = await business();
  const yesterday = addDays(today, -1);
  const [report, hours, profit, prev, low] = await Promise.all([
    c.sales.report({ from: today, to: today }),
    c.insights.hourlySales(today),
    c.insights.grossProfit({ from: today, to: today }),
    c.insights.dailySales({ from: yesterday, to: yesterday }),
    config.modules.includes("inventory") ? c.inventory.lowStock() : Promise.resolve([]),
  ]);
  return {
    ...moneyFormat(config),
    d: today,
    s: report.total,
    q: report.count,
    g: profit.coverage > 0 ? round0(profit.profit) : null,
    y: prev[0]?.total ?? 0,
    h: hours.map(round0),
    k: low.length,
    u: time,
    o: hour,
  };
}

export type ChartKind = "d" | "p" | "m" | "h";

/** Gráficos. {l,c,k tipo,r días,s inicio,v valores,x etiquetas,t total,p periodo anterior,w semanal,g filas del mapa,o hora inicial,b mejor momento} */
export async function chartState(kind: ChartKind, range: number) {
  const c = core();
  const { config, today } = await business();
  const r = [7, 30, 90].includes(range) ? range : 30;
  const from = addDays(today, -(r - 1));
  const prevFrom = addDays(from, -r);
  const prevTo = addDays(from, -1);
  const base = { ...moneyFormat(config), k: kind, r };
  const totalOf = (rows: { total: number }[]) => rows.reduce((a, b) => a + b.total, 0);

  if (kind === "d") {
    const [days, prev] = await Promise.all([c.insights.dailySales({ from, to: today }), c.insights.dailySales({ from: prevFrom, to: prevTo })]);
    if (r === 90) {
      // 13 semanas: la primera empieza 90 días atrás y cada barra suma 7 días.
      const weeks: number[] = [];
      for (let i = 0; i < days.length; i += 7) weeks.push(round0(totalOf(days.slice(i, i + 7))));
      return { ...base, s: from, v: weeks, w: 1, t: round0(totalOf(days)), p: round0(totalOf(prev)) };
    }
    return { ...base, s: from, v: days.map((d) => round0(d.total)), t: totalOf(days), p: totalOf(prev) };
  }
  if (kind === "p") {
    const [top, days, prev] = await Promise.all([
      c.insights.topProducts({ from, to: today, limit: 6 }),
      c.insights.dailySales({ from, to: today }),
      c.insights.dailySales({ from: prevFrom, to: prevTo }),
    ]);
    return { ...base, x: top.map((p) => short(p.name, 26)), v: top.map((p) => round0(p.total)), t: totalOf(days), p: totalOf(prev) };
  }
  if (kind === "m") {
    const mix = await c.insights.paymentMix({ from, to: today });
    const other = config.locale === "en" ? "Unspecified" : "Sin especificar";
    return { ...base, x: mix.map((m) => short(m.method ?? other, 20)), v: mix.map((m) => round0(m.total)), t: totalOf(mix) };
  }
  // Mapa de calor: 4 semanas, filas = días (lunes primero), columnas = horas con ventas (al menos 8-20 h).
  const grid = await c.insights.salesHeatmap(28);
  let first = 8;
  let last = 20;
  grid.forEach((row) => row.forEach((v, h) => v > 0 && ((first = Math.min(first, h)), (last = Math.max(last, h)))));
  const max = Math.max(1, ...grid.flat());
  const g = grid.map((row) =>
    row
      .slice(first, last + 1)
      .map((v) => (v > 0 ? Math.max(1, Math.round((v / max) * 9)) : 0))
      .join(""),
  );
  let best = { v: 0, d: 0, h: 0 };
  grid.forEach((row, d) => row.forEach((v, h) => v > best.v && (best = { v, d, h })));
  const names = config.locale === "en" ? ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] : ["lunes", "martes", "miércoles", "jueves", "viernes", "sábados", "domingos"];
  return { ...base, r: 28, g, o: first, b: best.v > 0 ? `${names[best.d]} ${best.h}:00–${best.h + 1}:00` : null, t: 0 };
}

/** Caja rápida. {l,c,p:[[nombre,precio,stock]],m:[medios]}; además los ids para atender los pedidos. */
export async function posState(variantIds?: string[]) {
  const c = core();
  const { config } = await business();
  let products = await c.insights.quickSaleProducts(12);
  if (variantIds) {
    // Misma lista y orden que el widget ya enviado: solo se refrescan precio y stock.
    const fresh = new Map(products.map((p) => [p.variantId, p]));
    const all = await c.inventory.listProducts();
    const byId = new Map(
      all.flatMap((p) => p.variants.map((v) => [v.id, { variantId: v.id, name: displayName(p.name, v.label), price: v.price ?? 0, stock: v.stock, unit: p.unit }] as const)),
    );
    products = variantIds.map((id) => fresh.get(id) ?? byId.get(id)).filter((p): p is NonNullable<typeof p> => Boolean(p));
  }
  const methods = config.paymentMethods.slice(0, 4);
  let list = products;
  let state = { ...moneyFormat(config), p: list.map((p) => [short(p.name, 24), p.price, p.stock]), m: methods };
  while (Buffer.byteLength(JSON.stringify(state)) > MAX_STATE_BYTES && list.length > 4) {
    list = list.slice(0, -1);
    state = { ...state, p: list.map((p) => [short(p.name, 24), p.price, p.stock]) };
  }
  // Nombres completos para la versión en texto (el widget los recorta para caber en su estado).
  return { state, variantIds: list.map((p) => p.variantId), methods, names: list.map((p) => p.name) };
}

/** Briefing. {l,c,d ayer,s,a promedio,w 7 días,m [mes,mes anterior],g,r [[nombre,días,stock]],x [[nombre,%,sugerido]],z} */
export async function briefingState() {
  const c = core();
  const { config, today } = await business();
  const day = addDays(today, -1);
  const monthStart = `${day.slice(0, 7)}-01`;
  const prevMonthStart = addDays(monthStart, -1).slice(0, 8) + "01";
  const elapsed = Number(day.slice(8, 10));
  const prevMonthSameDay = addDays(prevMonthStart, elapsed - 1);
  const hasInventory = config.modules.includes("inventory");
  const [week, avg, month, prevMonth, profit, forecast, costs, dead] = await Promise.all([
    c.insights.dailySales({ from: addDays(day, -6), to: day }),
    c.insights.sameWeekdayAverage(day),
    c.insights.dailySales({ from: monthStart, to: day }),
    c.insights.dailySales({ from: prevMonthStart, to: prevMonthSameDay < monthStart ? prevMonthSameDay : addDays(monthStart, -1) }),
    c.insights.grossProfit({ from: day, to: day }),
    hasInventory ? c.insights.stockForecast({ horizon: 5 }) : Promise.resolve([]),
    hasInventory ? c.insights.costChanges({ days: 7 }) : Promise.resolve([]),
    hasInventory ? c.insights.deadStock(30) : Promise.resolve([]),
  ]);
  const sum = (rows: { total: number }[]) => rows.reduce((a, b) => a + b.total, 0);
  const state = {
    ...moneyFormat(config),
    d: day,
    s: week[week.length - 1]?.total ?? 0,
    a: avg,
    w: week.map((d) => round0(d.total)),
    m: [round0(sum(month)), round0(sum(prevMonth))],
    g: profit.coverage > 0 ? round0(profit.profit) : null,
    r: forecast.slice(0, 5).map((f) => [short(f.name, 26), f.stock <= 0 ? 0 : (f.daysLeft ?? 0), f.stock]),
    x: costs.slice(0, 3).map((x) => [short(x.name, 26), x.changePct, x.suggestedPrice]),
    z: dead.length,
  };
  return { state, details: { forecast, costs, dead: dead.slice(0, 10), avg, profit } };
}
