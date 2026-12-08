import type { BusinessTemplate, FinanceTemplate, I18n } from "./types.ts";

const t = (es: string, en: string): I18n => ({ es, en });

const PAYMENT_METHODS = [t("Efectivo", "Cash"), t("Tarjeta", "Card"), t("Transferencia", "Bank transfer"), t("QR", "QR")];

const SIZE_SYSTEMS = {
  letters: ["XS", "S", "M", "L", "XL", "XXL"],
  pants: ["28", "30", "32", "34", "36", "38", "40"],
  shoes: ["34", "35", "36", "37", "38", "39", "40", "41", "42", "43", "44"],
  one: ["Única"],
} as const;

export const hardwareStore: BusinessTemplate = {
  type: "hardware_store",
  name: t("Ferretería", "Hardware store"),
  description: t(
    "Inventario con medidas y presentaciones, ventas y finanzas del negocio.",
    "Inventory with sizes and presentations, sales and business finances.",
  ),
  modules: ["inventory", "sales", "finance"],
  financeProfile: "business",
  paymentMethods: PAYMENT_METHODS,
  inventory: {
    units: [
      t("unidad", "unit"),
      t("caja", "box"),
      t("paquete", "pack"),
      t("bolsa", "bag"),
      t("metro", "meter"),
      t("rollo", "roll"),
      t("kilo", "kilogram"),
      t("litro", "liter"),
      t("galón", "gallon"),
      t("par", "pair"),
      t("juego", "set"),
    ],
    productFields: [
      { key: "brand", label: t("Marca", "Brand"), type: "text" },
      {
        key: "material",
        label: t("Material", "Material"),
        type: "select",
        options: [
          t("acero", "steel"),
          t("acero inoxidable", "stainless steel"),
          t("galvanizado", "galvanized"),
          t("bronce", "bronze"),
          t("cobre", "copper"),
          t("aluminio", "aluminum"),
          t("PVC", "PVC"),
          t("madera", "wood"),
          t("plástico", "plastic"),
          t("otro", "other"),
        ],
      },
      { key: "location", label: t("Ubicación", "Location"), type: "text" },
      { key: "supplier_code", label: t("Código del proveedor", "Supplier code"), type: "text" },
    ],
    variantAxes: [{ key: "size", label: t("Medida / presentación", "Size / presentation"), type: "text" }],
    categories: [
      { key: "hand_tools", name: t("Herramientas manuales", "Hand tools"), defaultMinStock: 3 },
      { key: "power_tools", name: t("Herramientas eléctricas", "Power tools"), defaultMinStock: 2 },
      { key: "fasteners", name: t("Tornillería y fijaciones", "Fasteners"), defaultMinStock: 50 },
      { key: "paint", name: t("Pinturas y accesorios", "Paint and supplies"), defaultMinStock: 5 },
      { key: "electrical", name: t("Electricidad", "Electrical"), defaultMinStock: 10 },
      { key: "plumbing", name: t("Plomería", "Plumbing"), defaultMinStock: 10 },
      { key: "construction", name: t("Construcción", "Construction"), defaultMinStock: 10 },
      { key: "adhesives", name: t("Adhesivos y selladores", "Adhesives and sealants"), defaultMinStock: 5 },
      { key: "garden", name: t("Jardinería", "Garden"), defaultMinStock: 3 },
      { key: "safety", name: t("Seguridad (EPP)", "Safety (PPE)"), defaultMinStock: 5 },
    ],
    examples: [
      { name: "Martillo de uña 16 oz", category: "hand_tools", unit: "unidad" },
      { name: "Taladro percutor 650 W", category: "power_tools", unit: "unidad" },
      { name: "Tornillo autorroscante", category: "fasteners", unit: "caja", variants: [{ size: '1/2"' }, { size: '1"' }, { size: '2"' }] },
      { name: "Látex blanco", category: "paint", unit: "unidad", variants: [{ size: "1 L" }, { size: "4 L" }, { size: "galón" }] },
      { name: "Cable THW #12", category: "electrical", unit: "metro" },
      { name: "Tubo PVC", category: "plumbing", unit: "unidad", variants: [{ size: '1/2"' }, { size: '3/4"' }, { size: '1"' }] },
      { name: "Cemento portland 50 kg", category: "construction", unit: "bolsa" },
      { name: "Silicona transparente", category: "adhesives", unit: "unidad" },
      { name: "Guantes de nitrilo", category: "safety", unit: "par", variants: [{ size: "S" }, { size: "M" }, { size: "L" }] },
    ],
  },
};

export const clothingStore: BusinessTemplate = {
  type: "clothing_store",
  name: t("Tienda de ropa", "Clothing store"),
  description: t(
    "Inventario por talla y color, ventas y finanzas del negocio.",
    "Inventory by size and color, sales and business finances.",
  ),
  modules: ["inventory", "sales", "finance"],
  financeProfile: "business",
  paymentMethods: PAYMENT_METHODS,
  inventory: {
    units: [t("unidad", "unit"), t("par", "pair"), t("paquete", "pack")],
    productFields: [
      { key: "brand", label: t("Marca", "Brand"), type: "text" },
      {
        key: "gender",
        label: t("Género", "Gender"),
        type: "select",
        options: [t("mujer", "women"), t("hombre", "men"), t("unisex", "unisex"), t("niña", "girls"), t("niño", "boys")],
      },
      {
        key: "material",
        label: t("Material / tela", "Material / fabric"),
        type: "select",
        options: [
          t("algodón", "cotton"),
          t("poliéster", "polyester"),
          t("jean", "denim"),
          t("lino", "linen"),
          t("lana", "wool"),
          t("cuero", "leather"),
          t("sintético", "synthetic"),
          t("mezcla", "blend"),
        ],
      },
      {
        key: "season",
        label: t("Temporada", "Season"),
        type: "select",
        options: [t("verano", "summer"), t("invierno", "winter"), t("media estación", "mid-season"), t("todo el año", "all year")],
      },
    ],
    variantAxes: [
      { key: "size", label: t("Talla", "Size"), type: "select" },
      {
        key: "color",
        label: t("Color", "Color"),
        type: "text",
        suggestions: [
          t("negro", "black"),
          t("blanco", "white"),
          t("gris", "gray"),
          t("azul", "blue"),
          t("rojo", "red"),
          t("verde", "green"),
          t("beige", "beige"),
          t("rosado", "pink"),
        ],
      },
    ],
    categories: [
      { key: "tshirts", name: t("Camisetas", "T-shirts"), defaultMinStock: 3, variantOptions: { size: [...SIZE_SYSTEMS.letters] } },
      { key: "shirts", name: t("Camisas y blusas", "Shirts and blouses"), defaultMinStock: 2, variantOptions: { size: [...SIZE_SYSTEMS.letters] } },
      { key: "pants", name: t("Pantalones y jeans", "Pants and jeans"), defaultMinStock: 2, variantOptions: { size: [...SIZE_SYSTEMS.pants] } },
      { key: "dresses", name: t("Vestidos y faldas", "Dresses and skirts"), defaultMinStock: 2, variantOptions: { size: [...SIZE_SYSTEMS.letters] } },
      { key: "outerwear", name: t("Abrigos y chaquetas", "Coats and jackets"), defaultMinStock: 1, variantOptions: { size: [...SIZE_SYSTEMS.letters] } },
      { key: "underwear", name: t("Ropa interior", "Underwear"), defaultMinStock: 5, variantOptions: { size: [...SIZE_SYSTEMS.letters] } },
      { key: "sportswear", name: t("Deportiva", "Sportswear"), defaultMinStock: 2, variantOptions: { size: [...SIZE_SYSTEMS.letters] } },
      { key: "shoes", name: t("Calzado", "Shoes"), defaultMinStock: 1, variantOptions: { size: [...SIZE_SYSTEMS.shoes] } },
      { key: "accessories", name: t("Accesorios", "Accessories"), defaultMinStock: 3, variantOptions: { size: [...SIZE_SYSTEMS.one] } },
    ],
    examples: [
      { name: "Camiseta básica de algodón", category: "tshirts", unit: "unidad", variants: [{ size: "S", color: "negro" }, { size: "M", color: "negro" }, { size: "L", color: "blanco" }] },
      { name: "Jean slim", category: "pants", unit: "unidad", variants: [{ size: "30", color: "azul" }, { size: "32", color: "azul" }] },
      { name: "Chaqueta rompevientos", category: "outerwear", unit: "unidad", variants: [{ size: "M", color: "negro" }, { size: "L", color: "negro" }] },
      { name: "Zapatilla urbana", category: "shoes", unit: "par", variants: [{ size: "39", color: "blanco" }, { size: "40", color: "blanco" }] },
      { name: "Gorra", category: "accessories", unit: "unidad", variants: [{ size: "Única", color: "negro" }] },
    ],
  },
};

export const personalFinance: BusinessTemplate = {
  type: "personal_finance",
  name: t("Finanzas personales", "Personal finances"),
  description: t("Ingresos y gastos personales con resumen por mes y categoría.", "Personal income and expenses with monthly and category summaries."),
  modules: ["finance"],
  financeProfile: "personal",
  paymentMethods: [t("Efectivo", "Cash"), t("Débito", "Debit card"), t("Crédito", "Credit card"), t("Transferencia", "Bank transfer"), t("QR", "QR")],
  inventory: null,
};

export const businessFinance: BusinessTemplate = {
  type: "business_finance",
  name: t("Finanzas de empresa", "Business finances"),
  description: t(
    "Para negocios de servicios sin stock: ingresos, gastos y resúmenes.",
    "For service businesses without stock: income, expenses and summaries.",
  ),
  modules: ["finance"],
  financeProfile: "business",
  paymentMethods: PAYMENT_METHODS,
  inventory: null,
};

export const FINANCE_TEMPLATES: Record<"business" | "personal", FinanceTemplate> = {
  business: {
    profile: "business",
    paymentMethods: PAYMENT_METHODS,
    income: [
      { key: "sales", name: t("Ventas", "Sales") },
      { key: "services", name: t("Servicios", "Services") },
      { key: "other_income", name: t("Otros ingresos", "Other income") },
    ],
    expense: [
      { key: "merchandise_purchases", name: t("Compras de mercadería", "Merchandise purchases") },
      { key: "rent", name: t("Alquiler", "Rent") },
      { key: "salaries", name: t("Sueldos", "Salaries") },
      { key: "utilities", name: t("Servicios básicos", "Utilities") },
      { key: "shipping", name: t("Transporte y fletes", "Transport and shipping") },
      { key: "taxes", name: t("Impuestos", "Taxes") },
      { key: "marketing", name: t("Marketing", "Marketing") },
      { key: "maintenance", name: t("Mantenimiento", "Maintenance") },
      { key: "bank_fees", name: t("Comisiones bancarias", "Bank fees") },
      { key: "other_expense", name: t("Otros gastos", "Other expenses") },
    ],
    transactionFields: [
      { key: "receipt_number", label: t("Nro. de comprobante", "Receipt number"), type: "text" },
      { key: "counterparty", label: t("Proveedor / cliente", "Supplier / customer"), type: "text" },
    ],
  },
  personal: {
    profile: "personal",
    paymentMethods: personalFinance.paymentMethods,
    income: [
      { key: "salary", name: t("Sueldo", "Salary") },
      { key: "side_jobs", name: t("Trabajos extra", "Side jobs") },
      { key: "personal_sales", name: t("Ventas personales", "Personal sales") },
      { key: "gifts", name: t("Regalos", "Gifts") },
      { key: "other_income", name: t("Otros ingresos", "Other income") },
    ],
    expense: [
      { key: "groceries", name: t("Supermercado", "Groceries") },
      { key: "dining", name: t("Restaurantes y delivery", "Dining and delivery") },
      { key: "housing", name: t("Vivienda", "Housing") },
      { key: "utilities", name: t("Servicios", "Utilities") },
      { key: "transport", name: t("Transporte", "Transport") },
      { key: "health", name: t("Salud", "Health") },
      { key: "education", name: t("Educación", "Education") },
      { key: "entertainment", name: t("Entretenimiento", "Entertainment") },
      { key: "clothing", name: t("Ropa", "Clothing") },
      { key: "subscriptions", name: t("Suscripciones", "Subscriptions") },
      { key: "debt", name: t("Deudas y créditos", "Debt and loans") },
      { key: "savings", name: t("Ahorro e inversión", "Savings and investment") },
      { key: "other_expense", name: t("Otros gastos", "Other expenses") },
    ],
    transactionFields: [],
  },
};

/** Claves de categorías que los módulos usan automáticamente. */
export const SYSTEM_CATEGORY_KEYS = {
  salesIncome: "sales",
  purchasesExpense: "merchandise_purchases",
} as const;
