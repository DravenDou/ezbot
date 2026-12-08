export function money(value: number, currency: string, locale: string): string {
  try {
    return new Intl.NumberFormat(locale === "es" ? "es-419" : "en-US", { style: "currency", currency, maximumFractionDigits: 2 }).format(value);
  } catch {
    return `${currency} ${value.toFixed(2)}`;
  }
}

export function compactMoney(value: number, currency: string, locale: string): string {
  try {
    return new Intl.NumberFormat(locale === "es" ? "es-419" : "en-US", { style: "currency", currency, notation: "compact", maximumFractionDigits: 1 }).format(value);
  } catch {
    return `${currency} ${value.toFixed(0)}`;
  }
}

export function compactNumber(value: number, locale: string): string {
  return new Intl.NumberFormat(locale === "es" ? "es-419" : "en-US", { notation: "compact", maximumFractionDigits: 1 }).format(value);
}

export function quantity(value: number, locale: string): string {
  return new Intl.NumberFormat(locale === "es" ? "es-419" : "en-US", { maximumFractionDigits: 3 }).format(value);
}

/** "2026-12-08" -> "8 dic" (sin pasar por la zona horaria del servidor). */
export function shortDay(day: string, locale: string): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Intl.DateTimeFormat(locale === "es" ? "es-419" : "en-US", { day: "numeric", month: "short", timeZone: "UTC" }).format(Date.UTC(y!, m! - 1, d!));
}

export function timeAgo(iso: string, locale: string, now = Date.now()): string {
  // Un evento recién llegado puede ser unos segundos "más nuevo" que el reloj de la página: nunca en futuro.
  const seconds = Math.min(0, Math.round((new Date(iso).getTime() - now) / 1000));
  const rtf = new Intl.RelativeTimeFormat(locale === "es" ? "es-419" : "en-US", { numeric: "auto" });
  const abs = Math.abs(seconds);
  if (abs < 45) return rtf.format(0, "second");
  if (abs < 60) return rtf.format(seconds, "second");
  if (abs < 3600) return rtf.format(Math.round(seconds / 60), "minute");
  if (abs < 86400) return rtf.format(Math.round(seconds / 3600), "hour");
  return rtf.format(Math.round(seconds / 86400), "day");
}

/** Suma días a una fecha "YYYY-MM-DD" en calendario puro (UTC). */
export function addDays(day: string, delta: number): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! + delta)).toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) out.push(day);
  return out;
}
