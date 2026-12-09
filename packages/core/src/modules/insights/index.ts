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
} from "./service.ts";
