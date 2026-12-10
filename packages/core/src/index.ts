import { createDatabase, type Database } from "./shared/db.ts";
import { EventBus } from "./shared/events.ts";
import { createActivityModule } from "./modules/activity/index.ts";
import { createAssistantModule } from "./modules/assistant/index.ts";
import { createFinanceModule } from "./modules/finance/index.ts";
import { createHistoryModule } from "./modules/history/index.ts";
import { createSchedulerModule } from "./modules/scheduler/index.ts";
import { createInsightsModule } from "./modules/insights/index.ts";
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
  const insights = createInsightsModule({ db, setup });
  // Lo personal del dueño (pendientes, memoria, documentos): no publica eventos, así no aparece en la actividad del negocio.
  const assistant = createAssistantModule({ db, setup });
  // Copia buscable del chat y búsqueda en todo lo registrado (solo lee los demás schemas).
  const history = createHistoryModule({ db, setup });
  // Tareas que el dueño programa desde el chat ("cada viernes mándame las ventas"), guardadas para eve.
  const scheduler = createSchedulerModule({ db });

  finance.registerEventHandlers();
  // Actividad al final: registra el evento después de que los demás reaccionaron.
  activity.registerEventHandlers();

  // onChange: avisa de cada evento del negocio (corre dentro de la transacción: el listener no debe fallar ni esperar).
  const onChange = (listener: (name: string) => void) =>
    bus.onAny(async (_tx, event) => {
      try {
        listener(event.name);
      } catch {
        // Un listener nunca debe deshacer la operación.
      }
    });
  return { setup, inventory, sales, finance, activity, insights, assistant, history, scheduler, onChange, db, pool: database.pool, close: database.close };
}

export type Core = ReturnType<typeof createCore>;

export { DomainError, isDomainError, type DomainErrorCode } from "./shared/errors.ts";
export type { DomainEvents, DomainEventName } from "./shared/events.ts";
export { localDateParts } from "./shared/text.ts";
export { localClock, normalizeTime, zonedInstant } from "./shared/time.ts";
export { describeSchedule, nextCronRun, nextScheduleRun, parseCron, validateScheduleExpression, type ScheduleExpression } from "./shared/cron.ts";
export * from "./modules/setup/index.ts";
export * from "./modules/inventory/index.ts";
export * from "./modules/sales/index.ts";
export * from "./modules/finance/index.ts";
export * from "./modules/activity/index.ts";
export * from "./modules/insights/index.ts";
export * from "./modules/assistant/index.ts";
export * from "./modules/history/index.ts";
export * from "./modules/scheduler/index.ts";
export * from "./money.ts";
export { buildXlsx, type XlsxSheet, type XlsxColumn, type XlsxCell } from "./shared/xlsx.ts";
