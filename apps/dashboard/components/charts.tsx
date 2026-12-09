"use client";

import { useState } from "react";
import { Bar, BarChart, CartesianGrid, ReferenceLine, Tooltip, XAxis, YAxis, type TooltipContentProps } from "recharts";
import { change, compactNumber, money, shortDay } from "@/lib/format.ts";
import { Segmented } from "./segmented.tsx";
import { Delta } from "./ui.tsx";

/*
 * Marcas finas, extremos redondeados de 4px anclados a la base, 2px de separación,
 * grilla y ejes recesivos, un solo eje. Colores por rol (--series-1/2), validados.
 */

const AXIS_TICK = { fill: "var(--ink-2)", fontSize: 12 };

type SalesPoint = { day: string; total: number; count: number };
type FinancePoint = { day: string; income: number; expense: number };

function TooltipCard({ title, rows }: { title: string; rows: { color?: string; label: string; value: string }[] }) {
  return (
    <div className="rounded-[var(--radius-panel)] border border-line bg-surface px-3 py-2 text-[13px] shadow-lg">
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

const RANGES = [7, 14, 30] as const;
type Range = (typeof RANGES)[number];

/** Ventas por día con selector de 7, 14 o 30 días, total del periodo y cambio frente al periodo anterior. */
export function SalesTrend({
  daily,
  currency,
  locale,
  labels,
}: {
  /** Los últimos 60 días: alcanza para comparar 30 contra los 30 anteriores. */
  daily: SalesPoint[];
  currency: string;
  locale: string;
  labels: { title: string; ranges: string[]; vsPrevious: string[]; average: string; total: string; count: string; day: string; showTable: string; noData: string };
}) {
  const [range, setRange] = useState<Range>(14);
  const i = RANGES.indexOf(range);
  const data = daily.slice(-range);
  const previous = daily.slice(-range * 2, -range);
  const total = data.reduce((a, d) => a + d.total, 0);
  const before = previous.reduce((a, d) => a + d.total, 0);
  const average = total / range;
  const empty = data.every((d) => d.count === 0);

  return (
    <section className="min-w-0 rounded-[var(--radius-card)] border border-line bg-surface p-4 sm:p-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-semibold tracking-tight">{labels.title}</h2>
        <Segmented label={labels.title} value={range} onChange={setRange} options={RANGES.map((r, k) => ({ value: r, label: labels.ranges[k]! }))} />
      </div>
      <div className="mb-1 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="figure text-2xl sm:text-[28px]">{money(total, currency, locale)}</span>
        <Delta ratio={change(total, before)} locale={locale} label={labels.vsPrevious[i]} />
      </div>
      <p className="mb-3 flex items-center gap-2 text-[13px] text-ink-2">
        <span aria-hidden className="inline-block w-4 border-t-2 border-dashed border-ink-2" />
        {labels.average} {money(average, currency, locale)}
      </p>
      {empty ? (
        <p className="py-10 text-center text-[15px] text-ink-2">{labels.noData}</p>
      ) : (
        <>
          <BarChart responsive style={{ width: "100%", height: 200 }} data={data} margin={{ top: 8, right: 4, bottom: 0, left: 0 }} barCategoryGap={range === 30 ? 2 : "18%"}>
            <CartesianGrid vertical={false} stroke="var(--grid)" />
            <XAxis dataKey="day" tickFormatter={(d: string) => shortDay(d, locale)} tick={AXIS_TICK} tickLine={false} axisLine={{ stroke: "var(--axis)" }} interval="preserveStartEnd" minTickGap={24} />
            <YAxis tickFormatter={(v: number) => compactNumber(v, locale)} tick={AXIS_TICK} tickLine={false} axisLine={false} width={40} />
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
            <ReferenceLine
              y={average}
              stroke="var(--ink-2)"
              strokeDasharray="4 4"
              ifOverflow="extendDomain"
            />
            <Bar dataKey="total" name={labels.total} fill="var(--series-1)" radius={[4, 4, 0, 0]} maxBarSize={28} isAnimationActive={false} />
          </BarChart>
          <ChartTable
            summary={labels.showTable}
            head={[labels.day, labels.total, labels.count]}
            rows={data.filter((d) => d.count > 0).map((d) => [shortDay(d.day, locale), money(d.total, currency, locale), String(d.count)])}
          />
        </>
      )}
    </section>
  );
}

export function FinanceChart({
  data,
  currency,
  locale,
  labels,
}: {
  data: FinancePoint[];
  currency: string;
  locale: string;
  labels: { income: string; expense: string; day: string; showTable: string };
}) {
  return (
    <div>
      {/* Leyenda: identifica cada serie sin depender solo del color (los totales van arriba, en cifras). */}
      <ul className="mb-2 flex flex-wrap gap-x-5 gap-y-1 text-[13px] text-ink-2">
        <li className="flex items-center gap-2">
          <span aria-hidden className="inline-block size-2.5 rounded-[3px] bg-series-1" />
          {labels.income}
        </li>
        <li className="flex items-center gap-2">
          <span aria-hidden className="inline-block size-2.5 rounded-[3px] bg-series-2" />
          {labels.expense}
        </li>
      </ul>
      <BarChart responsive style={{ width: "100%", height: 180 }} data={data} margin={{ top: 4, right: 4, bottom: 0, left: 0 }} barGap={2} barCategoryGap="20%">
        <CartesianGrid vertical={false} stroke="var(--grid)" />
        <XAxis dataKey="day" tickFormatter={(d: string) => shortDay(d, locale)} tick={AXIS_TICK} tickLine={false} axisLine={{ stroke: "var(--axis)" }} interval="preserveStartEnd" minTickGap={24} />
        <YAxis tickFormatter={(v: number) => compactNumber(v, locale)} tick={AXIS_TICK} tickLine={false} axisLine={false} width={40} />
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
        <Bar dataKey="income" name={labels.income} fill="var(--series-1)" radius={[4, 4, 0, 0]} maxBarSize={14} isAnimationActive={false} />
        <Bar dataKey="expense" name={labels.expense} fill="var(--series-2)" radius={[4, 4, 0, 0]} maxBarSize={14} isAnimationActive={false} />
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
    <details className="mt-2 text-[13px]">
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
                <td key={i} className={`py-1.5 ${i > 0 ? "text-right" : ""}`}>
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
