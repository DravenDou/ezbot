import { createCore, type Core } from "@eveproy/core";

const globalForCore = globalThis as unknown as { eveproyCore?: Core };

/** Un solo pool por proceso (también entre recargas en desarrollo). El dashboard solo lee. */
export function core(): Core {
  if (!globalForCore.eveproyCore) {
    const databaseUrl = process.env.DATABASE_URL;
    if (!databaseUrl) throw new Error("DATABASE_URL is not set.");
    globalForCore.eveproyCore = createCore({ databaseUrl, poolSize: Number(process.env.DATABASE_POOL_SIZE ?? 5) });
  }
  return globalForCore.eveproyCore;
}
