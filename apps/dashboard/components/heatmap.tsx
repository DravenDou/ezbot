"use client";

import { useState } from "react";
import { money } from "@/lib/format.ts";
import { haptic } from "./telegram-shell.tsx";

const STEPS = ["bg-wash", "bg-[var(--heat-1)]", "bg-[var(--heat-2)]", "bg-[var(--heat-3)]", "bg-[var(--heat-4)]", "bg-[var(--heat-5)]"];

/**
 * Mapa de calor de ventas por día de la semana y hora (un solo tono, de claro a oscuro).
 * Tocar una celda muestra su monto en la línea de arriba; sin tocar, el mejor momento.
 */
export function SalesHeatmap({
  grid,
  currency,
  locale,
  labels,
}: {
  grid: number[][];
  currency: string;
  locale: string;
  labels: { bestTime: string; less: string; more: string; weekdays: string[]; weekdaysShort: string[]; hours: string[] };
}) {
  const [active, setActive] = useState<{ d: number; h: number } | null>(null);
  let first = 8;
  let last = 20;
  let best = { v: 0, d: 0, h: 0 };
  grid.forEach((row, d) =>
    row.forEach((v, h) => {
      if (v <= 0) return;
      first = Math.min(first, h);
      last = Math.max(last, h);
      if (v > best.v) best = { v, d, h };
    }),
  );
  const hours = Array.from({ length: last - first + 1 }, (_, i) => first + i);
  const max = Math.max(1, best.v);
  const step = (v: number) => (v <= 0 ? 0 : Math.min(5, Math.ceil((v / max) * 5)));
  const shown = active ?? (best.v > 0 ? best : null);
  const value = shown ? (grid[shown.d]?.[shown.h] ?? 0) : 0;

  return (
    <div>
      <p className="mb-3 min-h-5 text-[13px]" aria-live="polite">
        {shown ? (
          <>
            <span className="text-ink-2">{active ? "" : `${labels.bestTime}: `}</span>
            <span className="font-medium">
              {labels.weekdays[shown.d]}, {labels.hours[shown.h]}
            </span>
            <span className="tabular text-ink-2"> · {money(value, currency, locale)}</span>
          </>
        ) : null}
      </p>
      <div className="grid gap-[3px]" style={{ gridTemplateColumns: `1.75rem repeat(${hours.length}, minmax(0, 1fr))` }} onPointerLeave={() => setActive(null)}>
        {grid.map((row, d) => (
          <div key={d} className="contents">
            <span className="self-center text-[13px] text-ink-2">{labels.weekdaysShort[d]}</span>
            {hours.map((h) => {
              const v = row[h] ?? 0;
              const isActive = active?.d === d && active.h === h;
              return (
                <button
                  key={h}
                  type="button"
                  aria-label={`${labels.weekdays[d]}, ${labels.hours[h]}: ${money(v, currency, locale)}`}
                  onPointerEnter={(e) => e.pointerType === "mouse" && setActive({ d, h })}
                  onFocus={() => setActive({ d, h })}
                  onClick={() => {
                    haptic();
                    setActive(isActive ? null : { d, h });
                  }}
                  className={`h-6 rounded-[3px] sm:h-8 ${STEPS[step(v)]} ${isActive ? "ring-2 ring-ink ring-offset-1 ring-offset-surface" : ""}`}
                />
              );
            })}
          </div>
        ))}
        <span />
        {hours.map((h) => (
          <span key={h} className="tabular text-center text-[12px] leading-5 text-ink-2">
            {(h - first) % 3 === 0 ? h : ""}
          </span>
        ))}
      </div>
      <div className="mt-3 flex items-center justify-end gap-1.5 text-[13px] text-ink-2">
        <span>{labels.less}</span>
        {STEPS.slice(1).map((c) => (
          <span key={c} aria-hidden className={`size-3 rounded-[3px] ${c}`} />
        ))}
        <span>{labels.more}</span>
      </div>
    </div>
  );
}
