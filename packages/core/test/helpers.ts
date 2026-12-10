import { sql } from "drizzle-orm";
import { afterAll, beforeEach } from "vitest";
import { createCore, type Core } from "../src/index.ts";
import { TEST_URL } from "./env.ts";

/** Core conectado a la base de test, limpiado antes de cada test. */
export function useCore(): Core {
  const core = createCore({ databaseUrl: TEST_URL, poolSize: 4 });
  beforeEach(async () => {
    await core.db.execute(sql`
      TRUNCATE setup.business, setup.categories, setup.field_definitions,
        inventory.products, inventory.variants, inventory.stock_movements, inventory.purchases, inventory.purchase_lines,
        sales.sales, sales.sale_lines, finance.transactions, finance.recurring_transactions, finance.owner_draws,
        finance.savings_goals, finance.savings_movements, assistant.notes, assistant.memories, assistant.documents, history.messages, scheduler.schedules, activity.activity_log
      RESTART IDENTITY CASCADE`);
  });
  afterAll(async () => {
    await core.close();
  });
  return core;
}

export async function setupHardwareStore(core: Core) {
  return core.setup.applyTemplate({ type: "hardware_store", locale: "es", currency: "usd", timezone: "America/La_Paz", name: "Ferretería Don Pepe" });
}

export async function setupClothingStore(core: Core) {
  return core.setup.applyTemplate({ type: "clothing_store", locale: "es", currency: "USD", timezone: "America/Mexico_City" });
}
