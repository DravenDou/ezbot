"use client";

import { useEffect, useRef, useState } from "react";
import { money } from "@/lib/format.ts";

/**
 * Monto que cuenta hasta su valor al cargar (una vez) y rueda hasta el nuevo cuando entra una venta.
 * Sin animación si el sistema pide reducir el movimiento.
 */
export function AnimatedMoney({ value, currency, locale, className }: { value: number; currency: string; locale: string; className?: string }) {
  const [shown, setShown] = useState(value);
  const from = useRef(0);
  const frame = useRef<number | null>(null);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setShown(value);
      from.current = value;
      return;
    }
    const start = performance.now();
    const origin = from.current;
    const duration = 700;
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      setShown(origin + (value - origin) * eased);
      if (p < 1) frame.current = requestAnimationFrame(tick);
      else from.current = value;
    };
    frame.current = requestAnimationFrame(tick);
    return () => {
      if (frame.current) cancelAnimationFrame(frame.current);
      from.current = value;
    };
  }, [value]);

  return (
    <span className={className}>
      <span aria-hidden>{money(Math.round(shown * 100) / 100, currency, locale)}</span>
      <span className="sr-only">{money(value, currency, locale)}</span>
    </span>
  );
}
