import type { AssistantTools } from "../tools/assistant.ts";
import type { FinanceTools } from "../tools/finance.ts";
import type { HistoryTools } from "../tools/history.ts";
import type { InventoryTools } from "../tools/inventory.ts";
import type { OwnerTools } from "../tools/owner.ts";
import type { ReportTools } from "../tools/reports.ts";
import type { SalesTools } from "../tools/sales.ts";
import type { SetupTools } from "../tools/setup.ts";
import type { VisualTools } from "../tools/visual.ts";

type ToolName =
  | keyof (AssistantTools & FinanceTools & HistoryTools & InventoryTools & OwnerTools & ReportTools & SalesTools & SetupTools & VisualTools)
  | "ask_question"
  | "read_file";

/**
 * Si cada herramienta guarda datos o solo los lee. TypeScript exige que estén todas: una herramienta nueva
 * no compila hasta que se dice qué hace, así la lista no se queda vieja.
 */
const KINDS = {
  // Asistente
  add_note: "write",
  list_notes: "read",
  update_note: "write",
  save_document: "write",
  find_documents: "read",
  send_document: "read",
  delete_document: "write",
  // Finanzas
  record_transaction: "write",
  void_transaction: "write",
  finance_summary: "read",
  list_transactions: "read",
  add_recurring_expense: "write",
  list_recurring_expenses: "read",
  cancel_recurring_expense: "write",
  // Historial
  search_history: "read",
  forget_history: "write",
  // Inventario
  search_products: "read",
  list_inventory: "read",
  create_products: "write",
  add_product_variants: "write",
  update_product: "write",
  update_variant: "write",
  adjust_stock: "write",
  record_purchase: "write",
  void_purchase: "write",
  list_purchases: "read",
  low_stock_report: "read",
  preview_price_change: "read",
  apply_price_change: "write",
  // Plata del dueño
  record_owner_draw: "write",
  void_owner_draw: "write",
  owner_money: "read",
  create_savings_goal: "write",
  move_savings: "write",
  update_savings_goal: "write",
  // Reportes: mandan archivos o mensajes, no guardan datos
  export_excel: "read",
  prepare_supplier_orders: "read",
  // Ventas
  record_sale: "write",
  void_sale: "write",
  sales_report: "read",
  list_recent_sales: "read",
  // Configuración
  list_business_templates: "read",
  preview_business_template: "read",
  apply_business_template: "write",
  get_business_setup: "read",
  update_business_settings: "write",
  create_category: "write",
  update_category: "write",
  add_custom_field: "write",
  add_field_option: "write",
  add_list_value: "write",
  set_module: "write",
  // Vista
  business_insights: "read",
  show_chart: "read",
  open_quick_sale: "read",
  pin_live_panel: "read",
  // eve
  ask_question: "read",
  read_file: "read",
} as const satisfies Record<ToolName, "read" | "write">;

/** Herramientas que cambian datos: si alguna termina bien, el mensaje del usuario recibe 👍. */
export const WRITE_TOOLS: ReadonlySet<string> = new Set(Object.entries(KINDS).flatMap(([name, kind]) => (kind === "write" ? [name] : [])));
