import { createDatabase, type Database } from "./shared/db.ts";
import { EventBus } from "./shared/events.ts";
import { createActivityModule } from "./modules/activity/index.ts";
import { createFinanceModule } from "./modules/finance/index.ts";
import { createInventoryModule } from "./modules/inventory/index.ts";
import { createSalesModule } from "./modules/sales/index.ts";
import { createSetupModule } from "./modules/setup/index.ts";

/**
 * Raíz de composición del monolito modular: crea cada módulo con sus dependencias
 * explícitas y registra las reacciones entre módulos (eventos).
 */
export function createCore(options: { databaseUrl: string; poolSize?: number }) {
  const database: Database = createDatabase(options.databaseUrl, { max: options.poolSize });
  const { db } = database;
  const bus = new EventBus();

  const setup = createSetupModule({ db, bus });
  const inventory = createInventoryModule({ db, bus, setup });
  const sales = createSalesModule({ db, bus, setup, inventory });
  const finance = createFinanceModule({ db, bus, setup });
  const activity = createActivityModule({ db, bus });

  finance.registerEventHandlers();
  // Actividad al final: registra el evento después de que los demás reaccionaron.
  activity.registerEventHandlers();

  return { setup, inventory, sales, finance, activity, db, pool: database.pool, close: database.close };
}

export type Core = ReturnType<typeof createCore>;

export { DomainError, isDomainError, type DomainErrorCode } from "./shared/errors.ts";
export type { DomainEvents, DomainEventName } from "./shared/events.ts";
export { localDateParts } from "./shared/text.ts";
export * from "./modules/setup/index.ts";
export * from "./modules/inventory/index.ts";
export * from "./modules/sales/index.ts";
export * from "./modules/finance/index.ts";
export * from "./modules/activity/index.ts";
