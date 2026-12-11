"use client";

import type { ActivityEntry } from "@eveproy/core";
import { useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";

export type ActivityEvent = ActivityEntry;

/** Lo que llega por el canal en vivo se valida antes de entrar al feed: un aviso mal formado se ignora en vez de romperlo. */
function parseActivity(raw: string): ActivityEvent | null {
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== "object" || value === null) return null;
    const { id, type, data, createdAt, truncated } = value as Record<string, unknown>;
    if (typeof id !== "number" || typeof type !== "string" || typeof createdAt !== "string") return null;
    const fields = typeof data === "object" && data !== null ? (data as Record<string, unknown>) : {};
    return { id, type, data: fields, createdAt, ...(truncated === true ? { truncated: true as const } : {}) };
  } catch {
    return null;
  }
}
type LiveState = { status: "connecting" | "live" | "offline"; events: ActivityEvent[] };

const LiveContext = createContext<LiveState>({ status: "connecting", events: [] });

/**
 * Abre UN EventSource por pestaña. Cada evento:
 *  1) se agrega al feed al instante,
 *  2) pide al servidor que vuelva a renderizar los datos (KPIs, gráficos, tablas).
 */
export function LiveProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [state, setState] = useState<LiveState>({ status: "connecting", events: [] });
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const source = new EventSource("/api/events");
    source.onopen = () => setState((s) => ({ ...s, status: "live" }));
    source.onerror = () => setState((s) => ({ ...s, status: source.readyState === EventSource.CLOSED ? "offline" : "connecting" }));
    source.addEventListener("activity", (message) => {
      const event = parseActivity((message as MessageEvent<string>).data);
      if (!event) return;
      setState((s) => ({ ...s, events: [event, ...s.events.filter((e) => e.id !== event.id)].slice(0, 100) }));
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
      // Varias escrituras de una misma operación llegan juntas: un solo refresh.
      refreshTimer.current = setTimeout(() => router.refresh(), 350);
    });
    return () => {
      source.close();
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
    };
  }, [router]);

  return <LiveContext value={state}>{children}</LiveContext>;
}

export function useLive(): LiveState {
  return useContext(LiveContext);
}

export function LiveBadge({ labels }: { labels: { live: string; reconnecting: string } }) {
  const { status } = useLive();
  const live = status === "live";
  return (
    <span className="inline-flex items-center gap-2 rounded-full bg-wash px-3 py-1.5 text-[13px] font-medium text-ink-2" role="status" aria-live="polite">
      <span className={`relative inline-flex size-2 rounded-full ${live ? "bg-good" : "bg-warning"}`}>
        {live ? <span className="absolute inline-flex size-full animate-ping rounded-full bg-good opacity-60 motion-reduce:hidden" /> : null}
      </span>
      {live ? labels.live : labels.reconnecting}
    </span>
  );
}
