"use client";

import { Package, Settings2, ShoppingCart, TriangleAlert, Truck, Undo2, Wallet, type LucideIcon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { timeAgo } from "@/lib/format.ts";
import { describeEvent, type Tone } from "./describe.ts";
import { useLive, type ActivityEvent } from "./live.tsx";

const ICONS: Record<Tone, LucideIcon> = {
  sale: ShoppingCart,
  purchase: Truck,
  money: Wallet,
  stock: Package,
  warning: TriangleAlert,
  config: Settings2,
  void: Undo2,
};

export function ActivityFeed({
  initial,
  locale,
  currency,
  labels,
}: {
  initial: ActivityEvent[];
  locale: string;
  currency: string;
  labels: { title: string; empty: string; warning: string };
}) {
  const { events } = useLive();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  // Al llegar un evento, el reloj se pone al día para que los tiempos relativos sean exactos.
  useEffect(() => setNow(Date.now()), [events]);

  const liveIds = useMemo(() => new Set(events.map((e) => e.id)), [events]);
  const merged = useMemo(() => {
    const seen = new Set<number>();
    return [...events, ...initial]
      .filter((e) => (seen.has(e.id) ? false : (seen.add(e.id), true)))
      // Los ingresos/gastos que generan ventas y compras ya se ven en su propio evento.
      .filter((e) => !(e.type === "transaction.recorded" && (e.data?.source === "sale" || e.data?.source === "purchase")))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id - a.id)
      .slice(0, 60);
  }, [events, initial]);

  return (
    <section aria-labelledby="feed-title" className="flex h-full max-h-[70dvh] min-h-0 flex-col overflow-hidden rounded-[var(--radius-card)] border border-line bg-surface lg:max-h-none">
      <h2 id="feed-title" className="border-b border-line px-4 py-4 text-base font-semibold tracking-tight sm:px-6">
        {labels.title}
      </h2>
      {merged.length === 0 ? (
        <p className="px-4 py-6 text-[15px] text-ink-2 sm:px-6">{labels.empty}</p>
      ) : (
        <ol className="min-h-0 flex-1 divide-y divide-[var(--border)] overflow-y-auto">
          {merged.map((event) => {
            const { text, tone } = describeEvent(event.type, event.data ?? {}, locale, currency);
            const Icon = ICONS[tone];
            return (
              <li key={event.id} className={`flex gap-3 px-4 py-3 text-[15px] leading-snug sm:px-6 ${liveIds.has(event.id) ? "flash-in" : ""}`}>
                <Icon
                  aria-hidden
                  className={`mt-0.5 size-4 shrink-0 ${tone === "warning" ? "text-warning" : tone === "sale" ? "text-series-1" : "text-ink-2"}`}
                />
                <div className="min-w-0 flex-1">
                  <p className="break-words">
                    {tone === "warning" ? <span className="sr-only">{labels.warning}: </span> : null}
                    {event.truncated ? event.type : text}
                  </p>
                  <time dateTime={event.createdAt} className="mt-0.5 block text-[13px] text-ink-2">
                    {timeAgo(event.createdAt, locale, now)}
                  </time>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
