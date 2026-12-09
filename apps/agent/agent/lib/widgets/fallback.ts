/**
 * Respaldo en texto para cuando Telegram no deja enviar un widget (por ejemplo INPUT_MEDIA_WIDGET_NOT_ALLOWED).
 * El panel pasa a ser un mensaje fijado que se edita con cada venta; los gráficos y el briefing, mensajes con barras.
 */
import { addDays, formatMoney, numberLocale } from "@eveproy/core";
import { callBot } from "../bot.ts";
import { core } from "../core.ts";
import { plainText, richMarkdown } from "../markdown.ts";
import { t } from "../locale.ts";
import type { briefingState, chartState, panelState, posState } from "./data.ts";

type PanelState = Awaited<ReturnType<typeof panelState>>;
type ChartState = Awaited<ReturnType<typeof chartState>>;
type BriefingState = Awaited<ReturnType<typeof briefingState>>["state"];
type PosState = Awaited<ReturnType<typeof posState>>["state"];

const BLOCKS = "▁▂▃▄▅▆▇█";
// Etiqueta (≤16) + barra + monto caben en una línea de código en el teléfono (~38 caracteres).
const BAR_WIDTH = 8;

/** Envía un mensaje enriquecido (o texto plano si la app no lo acepta). Devuelve el message_id. */
export async function sendRich(chatId: string, markdown: string): Promise<number | null> {
  const sent = await callBot<{ message_id: number }>("sendRichMessage", { chat_id: chatId, rich_message: { markdown: richMarkdown(markdown) } });
  if (sent.ok) return sent.result.message_id;
  const plain = await callBot<{ message_id: number }>("sendMessage", { chat_id: chatId, text: plainText(markdown) });
  return plain.ok ? plain.result.message_id : null;
}

async function money() {
  const config = await core().setup.requireBusiness();
  return { config, fmt: (value: number) => formatMoney(config, value) };
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function spark(values: number[]): string {
  const max = Math.max(0, ...values);
  return values.map((v) => (v > 0 && max > 0 ? BLOCKS[Math.min(7, Math.round((v / max) * 7))] : "·")).join("");
}

function bar(value: number, max: number): string {
  if (value <= 0 || max <= 0) return "";
  return "█".repeat(Math.max(1, Math.round((value / max) * BAR_WIDTH)));
}

function cut(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

/** Filas alineadas para un bloque de código: etiqueta, barra y valor. */
function bars(rows: { label: string; value: number; text: string }[]): string {
  const max = Math.max(0, ...rows.map((r) => r.value));
  const width = Math.max(...rows.map((r) => r.label.length));
  return ["```", ...rows.map((r) => `${r.label.padEnd(width)} ${bar(r.value, max).padEnd(BAR_WIDTH)} ${r.text}`), "```"].join("\n");
}

function shortDate(date: string, locale: string, withWeekday = false): string {
  const options: Intl.DateTimeFormatOptions = withWeekday ? { weekday: "short", day: "numeric", timeZone: "UTC" } : { day: "numeric", month: "short", timeZone: "UTC" };
  return new Intl.DateTimeFormat(locale === "en" ? "en-US" : "es", options).format(new Date(`${date}T12:00:00Z`)).replace(".", "");
}

/** "📈 +12% frente al periodo anterior" en su propia línea, o nada si no hay con qué comparar. */
function change(now: number, before: number | undefined, against = t("frente al periodo anterior", "vs the previous period")): string {
  if (!before || before <= 0) return "";
  const pct = Math.round(((now - before) / before) * 100);
  return `\n${pct >= 0 ? "📈" : "📉"} ${pct >= 0 ? "+" : ""}${pct}% ${against}`;
}

// ---------- Panel "Hoy" como mensaje fijado ----------

/** Texto HTML del panel: se manda con sendMessage y se actualiza con editMessageText. */
export async function panelHtml(state: PanelState): Promise<string> {
  const { fmt } = await money();
  const lines = [`📌 <b>${t("Hoy", "Today")}</b> · ${t("actualizado", "updated")} ${state.u}`];
  const sales = state.q === 1 ? t("1 venta", "1 sale") : t(`${state.q} ventas`, `${state.q} sales`);
  lines.push(`💰 ${t("Ventas", "Sales")}: <b>${escapeHtml(fmt(state.s))}</b> · ${sales}`);
  if (state.g !== null) lines.push(`📈 ${t("Ganancia", "Profit")}: <b>${escapeHtml(fmt(state.g))}</b>`);
  lines.push(`🗓 ${t("Ayer", "Yesterday")}: ${escapeHtml(fmt(state.y))}`);
  if (state.k > 0) lines.push(`⚠️ ${state.k === 1 ? t("1 producto por reponer", "1 product to restock") : t(`${state.k} productos por reponer`, `${state.k} products to restock`)}`);
  const sold = state.h.map((v, h) => (v > 0 ? h : -1)).filter((h) => h >= 0);
  const from = Math.min(8, ...sold);
  const to = Math.max(20, state.o, ...sold);
  lines.push(`<code>${from}h ${spark(state.h.slice(from, to + 1))} ${to}h</code>`);
  return lines.join("\n");
}

// ---------- Gráficos ----------

export async function chartMarkdown(state: ChartState): Promise<string> {
  const { config, fmt } = await money();
  const lang = config.locale;
  const range = t(`últimos ${state.r} días`, `last ${state.r} days`);
  const empty = t("Todavía no hay ventas en este periodo.", "No sales in this period yet.");

  if (state.k === "h") {
    const grid = "g" in state ? state.g : [];
    const start = "o" in state ? state.o : 8;
    if (!grid.some((row) => /[1-9]/.test(row))) return `### 📊 ${t("Horas con más ventas", "Busiest hours")} · ${t("últimas 4 semanas", "last 4 weeks")}\n\n${empty}`;
    const days = lang === "en" ? ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] : ["lun", "mar", "mié", "jue", "vie", "sáb", "dom"];
    const width = grid[0]?.length ?? 0;
    const rows = grid.map((row, i) => `${days[i]} ${[...row].map((d) => (d === "0" ? "·" : BLOCKS[Math.round(((Number(d) - 1) / 8) * 7)])).join("")}`);
    const best = "b" in state && state.b ? `\n\n🗓 ${t("Mejor momento", "Best time")}: **${state.b}**` : "";
    return [
      `### 📊 ${t("Horas con más ventas", "Busiest hours")} · ${t("últimas 4 semanas", "last 4 weeks")}`,
      "",
      "```",
      `    ${String(start).padEnd(width - 2)}${start + width - 1}h`,
      ...rows,
      "```",
    ].join("\n") + best;
  }

  const values = "v" in state ? state.v : [];
  const previous = "p" in state ? state.p : undefined;
  const total = state.t;
  if (values.every((v) => v <= 0)) {
    const title = { d: t("Ventas", "Sales"), p: t("Productos más vendidos", "Best sellers"), m: t("Medios de pago", "Payment methods") }[state.k];
    return `### 📊 ${title} · ${range}\n\n${empty}`;
  }

  if (state.k === "d") {
    const start = "s" in state ? state.s : addDays(new Date().toISOString().slice(0, 10), -(state.r - 1));
    let rows: { label: string; value: number; text: string }[];
    if (state.r === 7) {
      rows = values.map((v, i) => ({ label: shortDate(addDays(start, i), lang, true), value: v, text: fmt(v) }));
    } else {
      // 30 y 90 días: una fila por semana.
      const weekly = "w" in state && state.w ? values : chunk(values, 7).map((week) => week.reduce((a, b) => a + b, 0));
      rows = weekly.map((v, i) => ({ label: shortDate(addDays(start, i * 7), lang), value: v, text: fmt(v) }));
    }
    const note = state.r === 7 ? "" : `\n\n_${t("Cada fila es una semana, desde el día indicado.", "Each row is one week, starting on that day.")}_`;
    return `### 📊 ${t("Ventas", "Sales")} · ${range}\n\n${bars(rows)}\n\n💰 ${t("Total", "Total")}: **${fmt(total)}**${change(total, previous)}${note}`;
  }

  const labels = "x" in state ? state.x : [];
  const sum = values.reduce((a, b) => a + b, 0);
  const pct = (v: number) => (sum > 0 ? ` · ${Math.round((v / sum) * 100)}%` : "");
  const rows = values.map((v, i) => ({ label: cut(labels[i] ?? "", 16), value: v, text: `${fmt(v)}${state.k === "m" ? pct(v) : ""}` }));
  const title = state.k === "p" ? t("Productos más vendidos", "Best sellers") : t("Medios de pago", "Payment methods");
  return `### 📊 ${title} · ${range}\n\n${bars(rows)}\n\n💰 ${t("Ventas del periodo", "Sales in the period")}: **${fmt(total)}**${change(total, previous)}`;
}

function chunk<T>(list: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

// ---------- Briefing ----------

export async function briefingMarkdown(state: BriefingState): Promise<string> {
  const { config, fmt } = await money();
  const lines = [`### ☀️ ${t("Resumen de ayer", "Yesterday's summary")} · ${shortDate(state.d, config.locale, true)}`, ""];
  lines.push(`💰 ${t("Ventas", "Sales")}: **${fmt(state.s)}**${change(state.s, state.a, t("frente a un día normal", "vs a usual day"))}`);
  if (state.g !== null) lines.push(`💵 ${t("Ganancia estimada", "Estimated profit")}: **${fmt(state.g)}**`);
  lines.push(`🗓 ${t("Últimos 7 días", "Last 7 days")}: \`${spark(state.w)}\``);
  const [month, prevMonth] = state.m;
  lines.push(`🗓 ${t("Mes hasta ayer", "Month to date")}: **${fmt(month ?? 0)}**${change(month ?? 0, prevMonth, t("frente al mismo periodo del mes pasado", "vs the same period last month"))}`);
  if (state.r.length > 0) {
    lines.push("", `**⚠️ ${t("Se acaba pronto", "Running out")}**`);
    for (const row of state.r) {
      const [name, rawDays, stock] = row as [string, number, number];
      const days = Math.max(1, Math.round(rawDays));
      lines.push(`- ${name}: ${stock <= 0 ? t("agotado", "out of stock") : `${days <= 1 ? t("1 día", "1 day") : t(`${days} días`, `${days} days`)} (${t("quedan", "left")} ${new Intl.NumberFormat(numberLocale(config)).format(stock)})`}`);
    }
  }
  if (state.x.length > 0) {
    lines.push("", `**💸 ${t("Cambió el costo", "Cost changed")}**`);
    for (const row of state.x) {
      const [name, pct, suggested] = row as [string, number | null, number | null];
      if (pct === null) continue;
      lines.push(`- ${name}: ${pct >= 0 ? "+" : ""}${pct}%${suggested ? ` → ${t("precio sugerido", "suggested price")} ${fmt(suggested)}` : ""}`);
    }
  }
  if (state.z > 0) lines.push("", `📦 ${state.z === 1 ? t("1 producto sin ventas en 30 días.", "1 product with no sales in 30 days.") : t(`${state.z} productos sin ventas en 30 días.`, `${state.z} products with no sales in 30 days.`)}`);
  return lines.join("\n");
}

// ---------- Caja rápida ----------

export async function quickSaleMarkdown(state: PosState): Promise<string> {
  const { fmt } = await money();
  const first = state.p[0]?.[0] ?? t("martillos", "hammers");
  const lines = [
    t(
      "🧾 La caja rápida usa los widgets de Telegram, que todavía no se pueden enviar a este chat. Mientras tanto, escríbeme la venta o mándame un audio:",
      "🧾 The quick-sale register uses Telegram widgets, which can't be sent to this chat yet. Meanwhile, type the sale or send me a voice note:",
    ),
    `_${t(`«vendí 2 ${first} en efectivo»`, `"sold 2 ${first}, cash"`)}_`,
    "",
    `**${t("Más vendidos", "Best sellers")}**`,
    "",
    `| ${t("Producto", "Product")} | ${t("Precio", "Price")} | ${t("Stock", "Stock")} |`,
    "|:--|--:|--:|",
    ...state.p.slice(0, 8).map(([name, price, stock]) => `| ${String(name).replace(/\|/g, "/")} | ${fmt(Number(price))} | ${stock} |`),
  ];
  return lines.join("\n");
}
