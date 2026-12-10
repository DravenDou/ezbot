import { formatMoney } from "@eveproy/core";
import { core } from "./core.ts";

export type Locale = "es" | "en";

let cached: Locale = (process.env.DEFAULT_LOCALE as Locale) ?? "es";
let currency: string | null = null;

/** Idioma del negocio para textos fuera del modelo (prompts de aprobación). Se refresca en cada llamada al modelo. */
export function locale(): Locale {
  return cached;
}

export async function refreshLocale(): Promise<Locale> {
  const config = await core().setup.getBusiness();
  if (config) {
    cached = config.locale;
    currency = config.currency;
  }
  return cached;
}

/** Monto con el formato del negocio, para textos síncronos (prompts de aprobación). */
export function money(value: number): string {
  return currency ? formatMoney({ locale: cached, currency }, value) : String(value);
}

export function t(es: string, en: string): string {
  return cached === "es" ? es : en;
}

/** Fecha local legible para textos síncronos: "2027-03-31" -> "31 de marzo de 2027" / "March 31, 2027". */
export function dateLabel(date: string): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return new Intl.DateTimeFormat(cached === "es" ? "es-419" : "en-US", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(
    Date.UTC(y, m - 1, d),
  );
}
