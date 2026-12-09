import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import type { ReactNode } from "react";
import { signedPercent } from "@/lib/format.ts";

/** La única tarjeta del sistema: radio 20, borde de 1px, 16px de aire en el teléfono y 24 en escritorio. */
export function Card({ title, aside, children, className = "", id }: { title?: ReactNode; aside?: ReactNode; children: ReactNode; className?: string; id?: string }) {
  return (
    <section id={id} className={`min-w-0 rounded-[var(--radius-card)] border border-line bg-surface p-4 sm:p-6 ${className}`}>
      {title ? (
        <div className="mb-4 flex items-baseline justify-between gap-3">
          <h2 className="text-base font-semibold tracking-tight">{title}</h2>
          {aside ? <div className="shrink-0 text-[13px] text-ink-2">{aside}</div> : null}
        </div>
      ) : null}
      {children}
    </section>
  );
}

/** Dato secundario: etiqueta de 13px y cifra. */
export function Fact({ label, value, tone }: { label: string; value: ReactNode; tone?: "good" | "critical" }) {
  return (
    <div className="min-w-0">
      <p className="text-[13px] font-medium text-ink-2">{label}</p>
      <p className={`figure mt-0.5 truncate text-lg sm:text-xl ${tone === "critical" ? "text-critical-text" : tone === "good" ? "text-good-text" : ""}`}>{value}</p>
    </div>
  );
}

/** Subida o bajada con flecha y signo: nunca solo color. */
export function Delta({ ratio, locale, label }: { ratio: number | null; locale: string; label?: string }) {
  if (ratio === null) return null;
  const up = ratio >= 0;
  const Icon = up ? ArrowUpRight : ArrowDownRight;
  return (
    <span className="inline-flex flex-wrap items-center gap-x-1.5 text-[13px]">
      <span className={`inline-flex items-center gap-0.5 font-semibold tabular-nums ${up ? "text-good-text" : "text-critical-text"}`}>
        <Icon aria-hidden className="size-4" strokeWidth={2.25} />
        {signedPercent(ratio, locale)}
      </span>
      {label ? <span className="text-ink-2">{label}</span> : null}
    </span>
  );
}

/** Barra de nivel (stock frente al mínimo, participación). */
export function Meter({ value, tone = "neutral", label }: { value: number; tone?: "neutral" | "accent" | "warning" | "critical"; label?: string }) {
  const fill = tone === "critical" ? "bg-critical" : tone === "warning" ? "bg-warning" : tone === "accent" ? "bg-series-1" : "bg-ink-2";
  const width = Math.max(0, Math.min(1, value));
  return (
    <div role={label ? "img" : undefined} aria-label={label} className="h-1.5 w-full overflow-hidden rounded-full bg-wash">
      <div className={`hbar h-full rounded-full ${fill}`} style={{ width: `${width > 0 ? Math.max(width * 100, 4) : 0}%` }} />
    </div>
  );
}
