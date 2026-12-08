import { desc, lt, sql } from "drizzle-orm";
import type { Db, DbOrTx } from "../../shared/db.ts";
import type { EventBus } from "../../shared/events.ts";
import { activityLog } from "./schema.ts";

/** Canal de LISTEN/NOTIFY que escucha el dashboard. */
export const ACTIVITY_CHANNEL = "eveproy_activity";

/** NOTIFY tiene un límite de 8000 bytes: si el evento es grande, se manda solo la referencia. */
const MAX_NOTIFY_BYTES = 7000;

export type ActivityEntry = {
  id: number;
  type: string;
  data: Record<string, unknown>;
  createdAt: string;
};

type Deps = { db: Db; bus: EventBus };

export function createActivityModule({ db, bus }: Deps) {
  /**
   * Registra TODOS los eventos de dominio en el feed y los anuncia con pg_notify.
   * Postgres entrega el NOTIFY solo cuando la transacción se confirma, así que el
   * dashboard nunca ve una venta que después se revirtió.
   */
  function registerEventHandlers() {
    bus.onAny(async (tx, event) => {
      const [row] = await tx
        .insert(activityLog)
        .values({ type: event.name, data: event.payload as Record<string, unknown> })
        .returning();
      const entry: ActivityEntry = { id: row!.id, type: row!.type, data: row!.data, createdAt: row!.createdAt.toISOString() };
      let payload = JSON.stringify(entry);
      if (Buffer.byteLength(payload) > MAX_NOTIFY_BYTES) payload = JSON.stringify({ id: entry.id, type: entry.type, truncated: true });
      await tx.execute(sql`select pg_notify(${ACTIVITY_CHANNEL}, ${payload})`);
    });
  }

  async function listRecent(options: { limit?: number; beforeId?: number } = {}, tx: DbOrTx = db): Promise<ActivityEntry[]> {
    const rows = await tx
      .select()
      .from(activityLog)
      .where(options.beforeId ? lt(activityLog.id, options.beforeId) : undefined)
      .orderBy(desc(activityLog.id))
      .limit(options.limit ?? 50);
    return rows.map((r) => ({ id: r.id, type: r.type, data: r.data, createdAt: r.createdAt.toISOString() }));
  }

  return { registerEventHandlers, listRecent };
}

export type ActivityModule = ReturnType<typeof createActivityModule>;
