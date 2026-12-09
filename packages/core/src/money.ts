/**
 * Formato de dinero del negocio, igual en el chat, los widgets y el dashboard.
 * El idioma decide el texto; la moneda decide la región (separadores y símbolo): BOB → "Bs 1.234,50", USD → "$1,234.50".
 * Sin dependencias: se puede importar desde componentes de cliente ("@eveproy/core/money").
 */
const REGION_BY_CURRENCY: Record<string, string> = {
  BOB: "es-BO",
  MXN: "es-MX",
  ARS: "es-AR",
  COP: "es-CO",
  CLP: "es-CL",
  PEN: "es-PE",
  UYU: "es-UY",
  PYG: "es-PY",
  GTQ: "es-GT",
  CRC: "es-CR",
  DOP: "es-DO",
  HNL: "es-HN",
  NIO: "es-NI",
  VES: "es-VE",
  EUR: "es-ES",
};

const EN_REGION_BY_CURRENCY: Record<string, string> = { GBP: "en-GB", CAD: "en-CA", EUR: "en-IE", AUD: "en-AU" };

type MoneyConfig = { locale: string; currency: string };

/** Idioma con región (BCP 47) para formatear y símbolo corto de la moneda ("Bs", "$", "€", "S/"). */
export function moneyFormat(config: MoneyConfig): { l: string; c: string } {
  const currency = config.currency.toUpperCase();
  const l =
    config.locale === "en" ? (EN_REGION_BY_CURRENCY[currency] ?? "en-US") : (REGION_BY_CURRENCY[currency] ?? (currency === "USD" ? "es-US" : "es"));
  let c = currency;
  try {
    const parts = new Intl.NumberFormat(l, { style: "currency", currency, currencyDisplay: "narrowSymbol" }).formatToParts(1);
    c = parts.find((p) => p.type === "currency")?.value ?? currency;
  } catch {
    // Código desconocido para Intl: se muestra el código ISO.
  }
  return { l, c };
}

export function formatMoney(config: MoneyConfig, value: number, options: Intl.NumberFormatOptions = {}): string {
  const { l } = moneyFormat(config);
  try {
    return new Intl.NumberFormat(l, { style: "currency", currency: config.currency.toUpperCase(), currencyDisplay: "narrowSymbol", maximumFractionDigits: 2, ...options }).format(value);
  } catch {
    return `${config.currency.toUpperCase()} ${value.toFixed(2)}`;
  }
}

/** Números sin moneda con los mismos separadores que el dinero del negocio. */
export function numberLocale(config: MoneyConfig): string {
  return moneyFormat(config).l;
}
