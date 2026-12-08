import { isDomainError } from "@eveproy/core";

export type ToolResult<T> = ({ ok: true } & T) | { ok: false; error: { code: string; message: string; details?: Record<string, unknown> } };

/**
 * Ejecuta una operación de dominio y devuelve un resultado estructurado.
 * Los errores de negocio (sin stock, campo inválido...) vuelven como datos para que
 * el modelo los explique o corrija; los errores inesperados se lanzan.
 */
export async function run<T extends Record<string, unknown>>(fn: () => Promise<T>): Promise<ToolResult<T>> {
  try {
    return plain({ ok: true, ...(await fn()) });
  } catch (error) {
    if (isDomainError(error)) {
      return plain({ ok: false, error: { code: error.code, message: error.message, details: error.details } });
    }
    throw error;
  }
}

/** eve solo acepta resultados JSON puros: fechas a ISO, sin undefined ni clases. */
export function plain<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
