import { DomainError } from "./errors.ts";
import { sameText } from "./text.ts";

/** Devuelve el valor canónico de una lista configurable (métodos de pago, unidades). */
export function matchListValue(value: string, list: string[], what: string): string {
  const match = list.find((v) => sameText(v, value));
  if (!match) throw new DomainError("VALIDATION", `Unknown ${what} "${value}".`, { allowed: list });
  return match;
}
