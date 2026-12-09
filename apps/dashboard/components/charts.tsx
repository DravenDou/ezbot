"use client";

import { Bar, BarChart, CartesianGrid, Tooltip, XAxis, YAxis, type TooltipContentProps } from "recharts";
import { compactNumber, money, shortDay } from "@/lib/format.ts";

/*
 * Marcas finas, extremos redondeados de 4px anclados a la base, 2px de separación,
 * grilla y ejes recesivos, un solo eje. Colores por rol (--series-1/2), validados.
 */

const AXIS_TICK = { fill: "var(--ink-2)", fontSize: 11 };

type SalesPoint = { day: string; total: number; count: number };
type FinancePoint = { day: string; income: number; expense: number };

function TooltipCard({ title, rows }: { title: string; rows: { color?: string; label: string; value: string }[] }) {
  return (
    <div className="rounded-lg border border-line bg-surface px-3 py-2 text-xs shadow-lg">
      <p className="mb-1 font-medium text-ink">{title}</p>
      {rows.map((r) => (
        <p key={r.label} className="flex items-center gap-2 text-ink-2">
          {r.color ? <span aria-hidden className="inline-block size-2 rounded-sm" style={{ background: r.color }} /> : null}
          <span>{r.label}</span>
          <span className="tabular ml-auto pl-3 text-ink">{r.value}</span>
        </p>
      ))}
    </div>
  );
}

export function SalesChart({
  data,
  currency,
  locale,
  labels,
}: {
  data: SalesPoint[];
  currency: string;
  locale: string;
  labels: { total: string; count: string; day: string; showTable: string };
}) {
  return (
    <div>
      <BarChart responsive style={{ width: "100%", height: 220 }} data={data} margin={{ top: 8, right: 4, bottom: 0, left: 0 }} barCategoryGap={2}>
        <CartesianGrid vertical={false} stroke="var(--grid)" />
        <XAxis dataKey="day" tickFormatter={(d: string) => shortDay(d, locale)} tick={AXIS_TICK} tickLine={false} axisLine={{ stroke: "var(--axis)" }} interval="preserveStartEnd" minTickGap={16} />
        <YAxis tickFormatter={(v: number) => compactNumber(v, locale)} tick={AXIS_TICK} tickLine={false} axisLine={false} width={44} />
        <Tooltip
          cursor={{ fill: "var(--wash)" }}
          content={({ active, payload, label }: TooltipContentProps) =>
            active && payload?.length ? (
              <TooltipCard
                title={shortDay(String(label), locale)}
                rows={[
                  { color: "var(--series-1)", label: labels.total, value: money(Number(payload[0]?.payload.total ?? 0), currency, locale) },
                  { label: labels.count, value: String(payload[0]?.payload.count ?? 0) },
                ]}
              />
            ) : null
          }
        />
        <Bar dataKey="total" name={labels.total} fill="var(--series-1)" radius={[4, 4, 0, 0]} maxBarSize={32} isAnimationActive={false} />
      </BarChart>
      <ChartTable
        summary={labels.showTable}
        head={[labels.day, labels.total, labels.count]}
        rows={data.filter((d) => d.count > 0).map((d) => [shortDay(d.day, locale), money(d.total, currency, locale), String(d.count)])}
      />
    </div>
  );
}

export function FinanceChart({
  data,
  currency,
  locale,
  totals,
  labels,
}: {
  data: FinancePoint[];
  currency: string;
  locale: string;
  totals: { income: number; expense: number };
  labels: { income: string; expense: string; day: string; showTable: string };
}) {
  return (
    <div>
      {/* Leyenda con totales: identifica cada serie sin depender solo del color. */}
      <ul className="mb-2 flex flex-wrap gap-x-5 gap-y-1 text-xs text-ink-2">
        <li className="flex items-center gap-2">
          <span aria-hidden className="inline-block size-2.5 rounded-sm bg-series-1" />
          {labels.income} <span className="tabular text-ink">{money(totals.income, currency, locale)}</span>
        </li>
        <li className="flex items-center gap-2">
          <span aria-hidden className="inline-block size-2.5 rounded-sm bg-series-2" />
          {labels.expense} <span className="tabular text-ink">{money(totals.expense, currency, locale)}</span>
        </li>
      </ul>
      <BarChart responsive style={{ width: "100%", height: 200 }} data={data} margin={{ top: 4, right: 4, bottom: 0, left: 0 }} barGap={2} barCategoryGap="20%">
        <CartesianGrid vertical={false} stroke="var(--grid)" />
        <XAxis dataKey="day" tickFormatter={(d: string) => shortDay(d, locale)} tick={AXIS_TICK} tickLine={false} axisLine={{ stroke: "var(--axis)" }} interval="preserveStartEnd" minTickGap={16} />
        <YAxis tickFormatter={(v: number) => compactNumber(v, locale)} tick={AXIS_TICK} tickLine={false} axisLine={false} width={44} />
        <Tooltip
          cursor={{ fill: "var(--wash)" }}
          content={({ active, payload, label }: TooltipContentProps) =>
            active && payload?.length ? (
              <TooltipCard
                title={shortDay(String(label), locale)}
                rows={[
                  { color: "var(--series-1)", label: labels.income, value: money(Number(payload[0]?.payload.income ?? 0), currency, locale) },
                  { color: "var(--series-2)", label: labels.expense, value: money(Number(payload[0]?.payload.expense ?? 0), currency, locale) },
                ]}
              />
            ) : null
          }
        />
        <Bar dataKey="income" name={labels.income} fill="var(--series-1)" radius={[4, 4, 0, 0]} maxBarSize={16} isAnimationActive={false} />
        <Bar dataKey="expense" name={labels.expense} fill="var(--series-2)" radius={[4, 4, 0, 0]} maxBarSize={16} isAnimationActive={false} />
      </BarChart>
      <ChartTable
        summary={labels.showTable}
        head={[labels.day, labels.income, labels.expense]}
        rows={data.filter((d) => d.income > 0 || d.expense > 0).map((d) => [shortDay(d.day, locale), money(d.income, currency, locale), money(d.expense, currency, locale)])}
      />
    </div>
  );
}

function ChartTable({ summary, head, rows }: { summary: string; head: string[]; rows: string[][] }) {
  if (rows.length === 0) return null;
  return (
    <details className="mt-2 text-xs">
      <summary className="cursor-pointer py-3 text-ink-2 hover:text-ink">{summary}</summary>
      <table className="tabular mt-2 w-full text-left">
        <thead className="text-ink-2">
          <tr>
            {head.map((h, i) => (
              <th key={h} className={`py-1 font-normal ${i > 0 ? "text-right" : ""}`}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r[0]} className="border-t border-line">
              {r.map((cell, i) => (
                <td key={i} className={`py-1 ${i > 0 ? "text-right" : ""}`}>
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}
