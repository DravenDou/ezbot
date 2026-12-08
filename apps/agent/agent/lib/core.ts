import { createCore, type Core } from "@eveproy/core";

let instance: Core | undefined;

/** Núcleo de negocio compartido por todas las tools del proceso (un pool de conexiones). */
export function core(): Core {
  if (!instance) {
    const databaseUrl = process.env.DATABASE_URL;
    if (!databaseUrl) throw new Error("DATABASE_URL is not set.");
    instance = createCore({ databaseUrl, poolSize: Number(process.env.DATABASE_POOL_SIZE ?? 10) });
  }
  return instance;
}
