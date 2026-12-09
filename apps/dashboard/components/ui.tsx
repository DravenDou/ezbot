import type { ReactNode } from "react";

export function Card({ title, children, className = "" }: { title?: string; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-xl border border-line bg-surface p-4 ${className}`}>
      {title ? <h2 className="mb-3 text-sm font-medium">{title}</h2> : null}
      {children}
    </section>
  );
}

/** Tile de KPI: etiqueta, cifra principal y una línea de contexto. */
export function StatTile({ label, value, hint, tone }: { label: string; value: string; hint?: ReactNode; tone?: "good" | "critical" }) {
  return (
    <div className="rounded-xl border border-line bg-surface p-4">
      <p className="text-xs text-ink-2">{label}</p>
      <p className={`mt-1 text-xl font-semibold tracking-tight tabular-nums sm:text-2xl ${tone === "critical" ? "text-critical" : tone === "good" ? "text-good-text" : ""}`}>{value}</p>
      {hint ? <div className="mt-1 text-xs text-ink-2">{hint}</div> : null}
    </div>
  );
}
