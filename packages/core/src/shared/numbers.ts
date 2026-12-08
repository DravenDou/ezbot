import { DomainError } from "./errors.ts";

/**
 * Postgres `numeric` llega como string desde node-postgres para no perder precisión.
 * Estos helpers convierten en los bordes; la aritmética de stock se hace en SQL.
 */
export function toNumber(value: string | number | null | undefined): number {
  if (value === null || value === undefined) return 0;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

export function toNullableNumber(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  return toNumber(value);
}

/** Cantidad con hasta 3 decimales (metros, kilos), como string para `numeric(14,3)`. */
export function qty(value: number): string {
  return round(value, 3).toString();
}

/** Monto con 2 decimales, como string para `numeric(14,2)`. */
export function money(value: number): string {
  return round(value, 2).toFixed(2);
}

export function round(value: number, decimals: number): number {
  const f = 10 ** decimals;
  return Math.round((value + Number.EPSILON) * f) / f;
}

/** Tope de numeric(14,2) / numeric(14,3): más allá Postgres lanza "numeric field overflow". */
const MAX_VALUE = { 2: 1e12, 3: 1e11 } as const;

function check(value: number, decimals: 2 | 3, name: string, positive: boolean): number {
  const message = positive ? `${name} must be greater than zero.` : `${name} must be zero or more.`;
  if (!Number.isFinite(value) || value < 0) throw new DomainError("VALIDATION", message);
  // Se valida el valor ya redondeado: 0.004 se guarda como 0.00 y no es un monto positivo.
  const rounded = round(value, decimals);
  if (positive && !(rounded > 0)) throw new DomainError("VALIDATION", message);
  if (rounded >= MAX_VALUE[decimals]) throw new DomainError("VALIDATION", `${name} is too large.`);
  return rounded;
}

/** Monto (2 decimales) mayor que cero; devuelve el valor redondeado. */
export const positiveMoney = (value: number, name: string): number => check(value, 2, name, true);
/** Monto (2 decimales) de cero o más; devuelve el valor redondeado. */
export const nonNegativeMoney = (value: number, name: string): number => check(value, 2, name, false);
/** Cantidad (3 decimales) mayor que cero; devuelve el valor redondeado. */
export const positiveQty = (value: number, name: string): number => check(value, 3, name, true);
/** Cantidad (3 decimales) de cero o más; devuelve el valor redondeado. */
export const nonNegativeQty = (value: number, name: string): number => check(value, 3, name, false);
