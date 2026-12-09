"use client";

import { useState } from "react";
import { money } from "@/lib/format.ts";
import { AnimatedMoney } from "./animated-number.tsx";
import { haptic } from "./telegram-shell.tsx";

type Labels = { today: string; yesterday: string; byHour: string; hours: string[] };

/**
 * Ventas por hora de hoy junto a las de ayer (barra gris), con una lectura arriba que cambia
 * al tocar o pasar el mouse por una hora. Cada hora es un botón: también se recorre con el teclado.
 */
export function HourlyBars({
  today,
  yesterday,
  hour,
  currency,
  locale,
  labels,
}: {
  today: number[];
  yesterday: number[];
  hour: number;
  currency: string;
  locale: string;
  labels: Labels;
}) {
  const [active, setActive] = useState<number | null>(null);
  const sold = today.map((v, h) => (v > 0 || (yesterday[h] ?? 0) > 0 ? h : -1)).filter((h) => h >= 0);
  const first = Math.min(8, ...sold);
  const last = Math.max(20, hour, ...sold);
  const hours = Array.from({ length: last - first + 1 }, (_, i) => first + i);
  const max = Math.max(1, ...hours.map((h) => Math.max(today[h] ?? 0, yesterday[h] ?? 0)));
  const todaySoFar = today.reduce((a, b) => a + b, 0);
  const yesterdaySoFar = yesterday.slice(0, hour + 1).reduce((a, b) => a + b, 0);
  const shownToday = active === null ? todaySoFar : (today[active] ?? 0);
  const shownYesterday = active === null ? yesterdaySoFar : (yesterday[active] ?? 0);
  const ticks = hours.filter((h) => (h - first) % 3 === 0);

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className="text-[13px] font-medium text-ink-2" aria-live="polite">
          {active === null ? labels.byHour : labels.hours[active]}
        </p>
        <ul className="flex gap-4 text-[13px]">
          <li className="flex items-center gap-1.5">
            <span aria-hidden className="size-2.5 rounded-[3px] bg-series-1" />
            <span className="text-ink-2">{labels.today}</span>
            <span className="tabular font-medium">{money(shownToday, currency, locale)}</span>
          </li>
          <li className="flex items-center gap-1.5">
            <span aria-hidden className="size-2.5 rounded-[3px] bg-ghost" />
            <span className="text-ink-2">{labels.yesterday}</span>
            <span className="tabular font-medium">{money(shownYesterday, currency, locale)}</span>
          </li>
        </ul>
      </div>
      <div className="relative h-28 border-b border-axis" onPointerLeave={() => setActive(null)}>
        <div className="absolute inset-0 flex">
          {hours.map((h) => {
            const t = today[h] ?? 0;
            const y = yesterday[h] ?? 0;
            const isActive = active === h;
            return (
              <button
                key={h}
                type="button"
                aria-label={`${labels.hours[h]}: ${labels.today} ${money(t, currency, locale)}, ${labels.yesterday} ${money(y, currency, locale)}`}
                onPointerEnter={(e) => e.pointerType === "mouse" && setActive(h)}
                onClick={() => {
                  haptic();
                  setActive(isActive ? null : h);
                }}
                onFocus={() => setActive(h)}
                className={`group relative flex h-full flex-1 items-end justify-center gap-[2px] rounded-t-md outline-offset-0 ${isActive ? "bg-wash" : ""}`}
              >
                <span className="bar w-[34%] max-w-2 rounded-t-[3px] bg-ghost" style={{ height: `${(y / max) * 100}%` }} />
                <span
                  className={`bar w-[34%] max-w-2 rounded-t-[3px] ${h > hour ? "bg-transparent" : "bg-series-1"}`}
                  style={{ height: `${(t / max) * 100}%` }}
                />
                {h === hour ? <span aria-hidden className="absolute -bottom-[5px] left-1/2 size-[7px] -translate-x-1/2 rounded-full border-2 border-surface bg-ink" /> : null}
              </button>
            );
          })}
        </div>
      </div>
      <div className="relative mt-2 h-4 text-[13px] text-ink-2">
        {ticks.map((h) => (
          <span key={h} className="tabular absolute -translate-x-1/2" style={{ left: `${((h - first + 0.5) / hours.length) * 100}%` }}>
            {h}h
          </span>
        ))}
      </div>
    </div>
  );
}

/** La cifra principal del día. */
export function TodayTotal({ total, currency, locale }: { total: number; currency: string; locale: string }) {
  return <AnimatedMoney value={total} currency={currency} locale={locale} className="figure enter block text-[44px] leading-none sm:text-[56px]" />;
}
