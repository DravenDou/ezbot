// API pública del módulo inventory.
export {
  createInventoryModule,
  type InventoryModule,
  type ProductView,
  type VariantView,
  type VariantInput,
  type CreateProductInput,
  type LowStockItem,
  type ResolvedLine,
  type StockLine,
  type PriceChangeInput,
  type PriceChangeLine,
  type PriceChangePlan,
  computePrice,
} from "./service.ts";
export * as inventoryTables from "./schema.ts";
