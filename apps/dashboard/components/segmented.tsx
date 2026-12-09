"use client";

import { haptic } from "./telegram-shell.tsx";

/** Selector de opciones con un indicador que se desliza (solo transform). */
export function Segmented<T extends string | number>({
  options,
  value,
  onChange,
  label,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  label: string;
}) {
  const index = Math.max(0, options.findIndex((o) => o.value === value));
  return (
    <div role="group" aria-label={label} className="relative inline-grid rounded-full bg-wash p-1" style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}>
      <span
        aria-hidden
        className="absolute inset-y-1 left-1 rounded-full bg-surface shadow-[0_1px_2px_rgba(0,0,0,0.08)] transition-transform duration-[240ms] ease-[var(--ease)]"
        style={{ width: `calc((100% - 8px) / ${options.length})`, transform: `translateX(${index * 100}%)` }}
      />
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          aria-pressed={o.value === value}
          onClick={() => {
            if (o.value === value) return;
            haptic();
            onChange(o.value);
          }}
          className={`press relative z-[1] min-h-9 rounded-full px-3 text-[13px] font-medium whitespace-nowrap ${o.value === value ? "text-ink" : "text-ink-2 hover:text-ink"}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
