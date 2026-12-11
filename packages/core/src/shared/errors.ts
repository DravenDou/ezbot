/**
 * Errores de dominio. Las tools del agente los traducen a mensajes para el modelo,
 * así que cada uno lleva un `code` estable y `details` estructurados.
 */
export type DomainErrorCode =
  | "NOT_CONFIGURED"
  | "ALREADY_CONFIGURED"
  | "MODULE_INACTIVE"
  | "NOT_FOUND"
  | "VALIDATION"
  | "INSUFFICIENT_STOCK"
  | "DUPLICATE"
  | "ALREADY_VOIDED"
  /** Los datos cambiaron después de que el usuario aprobó: no se aplicó nada. */
  | "STALE";

export class DomainError extends Error {
  readonly code: DomainErrorCode;
  readonly details: Record<string, unknown>;

  constructor(code: DomainErrorCode, message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.name = "DomainError";
    this.code = code;
    this.details = details;
  }
}

export function isDomainError(error: unknown): error is DomainError {
  return error instanceof DomainError;
}

/**
 * ¿Es un error 23505 (violación de índice único) de Postgres? Drizzle envuelve el error de
 * node-postgres en `cause`, así que se recorre la cadena. Con `index` solo cuenta ese índice.
 */
export function isUniqueViolation(error: unknown, index?: string): boolean {
  for (let e: unknown = error, depth = 0; e && typeof e === "object" && depth < 5; e = (e as { cause?: unknown }).cause, depth++) {
    const pg = e as { code?: unknown; constraint?: unknown };
    if (pg.code === "23505") return index === undefined || pg.constraint === index;
  }
  return false;
}
