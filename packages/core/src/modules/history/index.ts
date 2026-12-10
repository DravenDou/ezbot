// API pública del módulo history: la copia buscable del chat y la búsqueda en todo lo registrado.
export {
  createHistoryModule,
  searchTerms,
  snippet,
  HISTORY_SOURCES,
  type HistoryHit,
  type HistoryModule,
  type HistorySearch,
  type HistorySource,
} from "./service.ts";
export * as historyTables from "./schema.ts";
