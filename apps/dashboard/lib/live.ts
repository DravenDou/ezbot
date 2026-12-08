import { ACTIVITY_CHANNEL } from "@eveproy/core";
import pg from "pg";

/**
 * Una sola conexión LISTEN por proceso, repartida entre todas las pestañas abiertas.
 * Postgres avisa (NOTIFY) en la misma transacción que guarda cada evento del negocio.
 */
type Listener = (payload: string) => void;

const state = globalThis as unknown as {
  eveproyLive?: { listeners: Set<Listener>; client: pg.Client | null; connecting: Promise<void> | null; retry: NodeJS.Timeout | null };
};
const live = (state.eveproyLive ??= { listeners: new Set(), client: null, connecting: null, retry: null });

async function connect(): Promise<void> {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  client.on("notification", (message) => {
    if (message.channel !== ACTIVITY_CHANNEL || !message.payload) return;
    for (const listener of live.listeners) listener(message.payload);
  });
  const reconnect = () => {
    if (live.client !== client) return;
    live.client = null;
    client.end().catch(() => {});
    if (live.listeners.size > 0 && !live.retry) {
      live.retry = setTimeout(() => {
        live.retry = null;
        ensureConnected();
      }, 2000);
    }
  };
  client.on("error", reconnect);
  client.on("end", reconnect);
  await client.connect();
  await client.query(`LISTEN ${ACTIVITY_CHANNEL}`);
  live.client = client;
}

function ensureConnected() {
  if (live.client || live.connecting) return;
  live.connecting = connect()
    .catch((error) => {
      console.error("[live] LISTEN failed", error);
      if (!live.retry) {
        live.retry = setTimeout(() => {
          live.retry = null;
          if (live.listeners.size > 0) ensureConnected();
        }, 3000);
      }
    })
    .finally(() => {
      live.connecting = null;
    });
}

export function subscribe(listener: Listener): () => void {
  live.listeners.add(listener);
  ensureConnected();
  return () => {
    live.listeners.delete(listener);
    if (live.listeners.size === 0 && live.client) {
      const client = live.client;
      live.client = null;
      client.end().catch(() => {});
    }
  };
}
