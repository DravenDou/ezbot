// API pública del módulo insights (solo lecturas para gráficos, panel y briefing).
export {
  createInsightsModule,
  displayName,
  addDays,
  daysBetween,
  weekdayOf,
  type InsightsModule,
  type StockForecastItem,
  type CostChange,
  type QuickSaleProduct,
  type RestockLine,
  type SupplierOrder,
  orderQuantity,
} from "./service.ts";
export type { ExportReport } from "./export.ts";
