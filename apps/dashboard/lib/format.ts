import { formatMoney, moneyFormat } from "@eveproy/core/money";

/** Mismo formato que el chat y los widgets: la moneda decide separadores y símbolo (BOB → "Bs 1.234,50"). */
export function money(value: number, currency: string, locale: string): string {
  return formatMoney({ currency, locale }, value);
}

/** Símbolo corto de la moneda ("Bs", "$", "€"); si el navegador no lo conoce, el código. */
export function currencySymbol(currency: string, locale: string): string {
  return moneyFormat({ currency, locale }).c;
}

export function compactMoney(value: number, currency: string, locale: string): string {
  return formatMoney({ currency, locale }, value, { notation: "compact", maximumFractionDigits: 1 });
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

/** Cambio relativo con signo: 0.124 -> "+12 %" (es) / "+12%" (en). */
export function signedPercent(ratio: number, locale: string): string {
  return new Intl.NumberFormat(locale === "es" ? "es-419" : "en-US", { style: "percent", maximumFractionDigits: 0, signDisplay: "exceptZero" }).format(ratio);
}

export function percent(ratio: number, locale: string): string {
  return new Intl.NumberFormat(locale === "es" ? "es-419" : "en-US", { style: "percent", maximumFractionDigits: 0 }).format(ratio);
}

/** "2026-12-08" -> "martes 8 de diciembre" / "Tuesday, December 8". */
export function longDay(day: string, locale: string): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Intl.DateTimeFormat(locale === "es" ? "es-419" : "en-US", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(Date.UTC(y!, m! - 1, d!));
}

/** Cambio relativo entre dos montos, o null si no hay base para comparar. */
export function change(now: number, before: number): number | null {
  return before > 0 ? (now - before) / before : null;
}

/** "1 unidad" / "18 unidades", "3 galones", "12 boxes". Las abreviaturas (kg, m, lt.) no cambian. */
export function withUnit(value: number, unit: string, locale: string): string {
  const q = quantity(value, locale);
  if (value === 1 || unit.length <= 2 || /[^a-záéíóúñü ]/i.test(unit)) return `${q} ${unit}`;
  const plural =
    locale === "en"
      ? /(s|x|z|ch|sh)$/i.test(unit)
        ? `${unit}es`
        : /[^aeiou]y$/i.test(unit)
          ? `${unit.slice(0, -1)}ies`
          : `${unit}s`
      : /[aeiouáéó]$/i.test(unit)
        ? `${unit}s`
        : /z$/i.test(unit)
          ? `${unit.slice(0, -1)}ces`
          : /s$/i.test(unit)
            ? unit
            : `${unit.replace(/á(?=[nl]$)/, "a").replace(/é(?=[nl]$)/, "e").replace(/í(?=[nl]$)/, "i").replace(/ó(?=[nl]$)/, "o").replace(/ú(?=[nl]$)/, "u")}es`;
  return `${q} ${plural}`;
}
