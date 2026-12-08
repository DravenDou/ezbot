/** "Código del proveedor" -> "codigo_del_proveedor" */
export function slugify(input: string): string {
  const base = input
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (base.length === 0) return "field";
  return /^[a-z]/.test(base) ? base : `f_${base}`;
}

/** Comparación tolerante a mayúsculas y acentos: "Galón" == "galon". */
export function sameText(a: string, b: string): boolean {
  return normalize(a) === normalize(b);
}

export function normalize(input: string): string {
  return input.normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();
}

export function isValidTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Fecha local (YYYY-MM-DD) y hora (0-23) en una zona horaria. */
export function localDateParts(date: Date, timezone: string): { date: string; hour: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return { date: `${get("year")}-${get("month")}-${get("day")}`, hour: Number(get("hour")) };
}
