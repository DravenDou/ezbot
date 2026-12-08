import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";

export type Db = NodePgDatabase;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type DbOrTx = Db | Tx;

export type Database = {
  db: Db;
  pool: pg.Pool;
  close: () => Promise<void>;
};

export function createDatabase(connectionString: string, options: { max?: number } = {}): Database {
  const pool = new pg.Pool({ connectionString, max: options.max ?? 10 });
  const db = drizzle({ client: pool });
  return { db, pool, close: () => pool.end() };
}

/**
 * Ejecuta `fn` dentro de una transacción. Si ya hay una (`tx`), la reutiliza:
 * así un módulo puede llamar a otro y todo queda en la misma unidad de trabajo.
 */
export async function inTx<T>(db: Db, tx: Tx | undefined, fn: (tx: Tx) => Promise<T>): Promise<T> {
  if (tx) return fn(tx);
  return db.transaction(fn);
}
