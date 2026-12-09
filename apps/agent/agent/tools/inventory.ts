import type { ProductView } from "@eveproy/core";
import { defineDynamic, defineTool } from "eve/tools";
import { always } from "eve/tools/approval";
import { z } from "zod";
import { core } from "../lib/core.ts";
import { t } from "../lib/locale.ts";
import { plain, run } from "../lib/result.ts";

const attributeValue = z.union([z.string(), z.number(), z.boolean()]);

const variantInput = z.object({
  options: z.record(z.string(), z.string()).optional().describe("Variant axis values, e.g. { size: 'M', color: 'negro' } or { size: '1/2\"' }."),
  stock: z.number().nonnegative().optional(),
  cost: z.number().nonnegative().optional(),
  price: z.number().nonnegative().optional(),
  minStock: z.number().nonnegative().optional(),
});

const productInput = z.object({
  name: z.string().min(1).describe("Clean product name without size/color (those go in variants)."),
  category: z.string().describe("Inventory category name or key."),
  unit: z.string().describe("Unit of sale, e.g. unidad, caja, metro."),
  attributes: z.record(z.string(), attributeValue).optional().describe("Values for the business's product fields (brand, material...)."),
  variants: z.array(variantInput).optional().describe("Omit for a product without variants."),
  stock: z.number().nonnegative().optional().describe("Initial stock. With variants, the stock of each variant that has none of its own."),
  cost: z.number().nonnegative().optional(),
  price: z.number().nonnegative().optional(),
  minStock: z.number().nonnegative().optional(),
});

/** Vista compacta para el modelo: lo necesario para decidir, con ids para operar. */
function compact(p: ProductView) {
  return {
    productId: p.id,
    name: p.name,
    category: p.category.name,
    unit: p.unit,
    attributes: p.attributes,
    variants: p.variants.map((v) => ({
      variantId: v.id,
      label: v.label,
      stock: v.stock,
      minStock: v.minStock,
      price: v.price,
      cost: v.cost,
      low: v.isLow,
    })),
  };
}

const search_products = defineTool({
  description:
    "Find products by approximate name (tolerates typos, accents and extra words). ALWAYS use this to get variantIds before selling, buying or adjusting stock.",
  inputSchema: z.object({ query: z.string().min(1), limit: z.number().int().min(1).max(20).optional() }),
  async execute({ query, limit }) {
    const found = await core().inventory.searchProducts(query, { limit: limit ?? 6 });
    return plain({ results: found.map((p) => ({ ...compact(p), matchScore: p.score })) });
  },
});

const list_inventory = defineTool({
  description: "List products with stock. Filter by category or only low-stock items. Also returns totals (units and value).",
  inputSchema: z.object({ category: z.string().optional(), lowOnly: z.boolean().optional() }),
  async execute({ category, lowOnly }) {
    return run(async () => {
      const categoryId = category ? (await core().setup.resolveCategory("inventory", category)).id : undefined;
      const products = await core().inventory.listProducts({ categoryId, lowOnly });
      return { products: products.map(compact), summary: await core().inventory.summary() };
    });
  },
});

const create_products = defineTool({
  description:
    "Create one or more NEW products (with optional initial stock). Use for an initial load from a handwritten list or when the user adds products. Search first to avoid duplicates. For a purchase invoice use record_purchase instead.",
  inputSchema: z.object({ products: z.array(productInput).min(1).max(60) }),
  approval: {
    request: always(),
    prompt: ({ input }) => {
      const lines = input.products
        .slice(0, 15)
        .map((p) => `• ${p.name}${p.variants?.length ? ` (${p.variants.length} var.)` : ""}${p.stock ? ` x${p.stock}` : ""}`);
      const more = input.products.length > 15 ? `\n… +${input.products.length - 15}` : "";
      return t(`¿Creo estos ${input.products.length} productos?\n`, `Create these ${input.products.length} products?\n`) + lines.join("\n") + more;
    },
  },
  async execute({ products }) {
    return run(async () => {
      const created = await core().db.transaction(async (tx) => {
        const out: ProductView[] = [];
        for (const p of products) out.push(await core().inventory.createProduct(p, tx));
        return out;
      });
      return { created: created.map(compact) };
    });
  },
});

const add_product_variants = defineTool({
  description: "Add new variants (sizes, colors, presentations) to an existing product.",
  inputSchema: z.object({ productId: z.string().uuid(), variants: z.array(variantInput).min(1) }),
  async execute({ productId, variants }) {
    return run(async () => ({ product: compact(await core().inventory.addVariants(productId, variants)) }));
  },
});

const update_product = defineTool({
  description: "Rename a product, change its category or unit, or set values of its fields (attributes are merged).",
  inputSchema: z.object({
    productId: z.string().uuid(),
    name: z.string().optional(),
    category: z.string().optional(),
    unit: z.string().optional(),
    attributes: z.record(z.string(), attributeValue).optional(),
  }),
  async execute({ productId, ...changes }) {
    return run(async () => ({ product: compact(await core().inventory.updateProduct(productId, changes)) }));
  },
});

const update_variant = defineTool({
  description: "Set price, cost or minimum stock of a variant. minStock null = use the category default.",
  inputSchema: z.object({
    variantId: z.string().uuid(),
    price: z.number().nonnegative().nullable().optional(),
    cost: z.number().nonnegative().nullable().optional(),
    minStock: z.number().nonnegative().nullable().optional(),
    applyToAllVariants: z.boolean().optional().describe("Apply the same change to every variant of the product."),
  }),
  async execute({ variantId, applyToAllVariants, ...changes }) {
    return run(async () => {
      if (!applyToAllVariants) return { product: compact(await core().inventory.updateVariant(variantId, changes)) };
      const { product } = await core().inventory.getVariant(variantId);
      let latest = product;
      await core().db.transaction(async (tx) => {
        for (const v of product.variants) latest = await core().inventory.updateVariant(v.id, changes, tx);
      });
      return { product: compact(latest) };
    });
  },
});

const adjust_stock = defineTool({
  description: "Correct the stock of a variant after a count, loss or mistake. Use delta (+/-) or setTo (exact count). Not for sales or purchases.",
  inputSchema: z.object({
    variantId: z.string().uuid(),
    delta: z.number().optional(),
    setTo: z.number().nonnegative().optional(),
    reason: z.string().describe("Why, in the user's words."),
  }),
  approval: {
    request: always(),
    prompt: ({ input }) =>
      input.setTo !== undefined
        ? t(`¿Dejo el stock en ${input.setTo}? (${input.reason})`, `Set stock to ${input.setTo}? (${input.reason})`)
        : t(`¿Ajusto el stock en ${input.delta}? (${input.reason})`, `Adjust stock by ${input.delta}? (${input.reason})`),
  },
  async execute(input) {
    return run(async () => {
      const result = await core().inventory.adjustStock(input);
      return { product: compact(result.product), lowStock: result.lowStock };
    });
  },
});

const purchaseLine = z.object({
  variantId: z.string().uuid().optional().describe("Existing variant (from search_products)."),
  newProduct: productInput
    .omit({ stock: true, variants: true })
    .extend({ variantOptions: z.record(z.string(), z.string()).optional() })
    .optional()
    .describe("Use instead of variantId when the invoice item does not exist yet."),
  quantity: z.number().positive(),
  unitCost: z.number().nonnegative(),
});

const record_purchase = defineTool({
  description:
    "Record a purchase invoice: stock comes in, costs update and (if finance is active) the expense is recorded. Each line uses an existing variantId or a newProduct to create on the fly. Show the extracted lines to the user before calling.",
  inputSchema: z.object({
    supplier: z.string().optional(),
    invoiceNumber: z.string().optional(),
    occurredOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    paymentMethod: z.string().optional(),
    lines: z.array(purchaseLine).min(1).max(80),
  }),
  approval: {
    request: always(),
    prompt: ({ input }) => {
      const total = input.lines.reduce((a, l) => a + l.quantity * l.unitCost, 0);
      const fresh = input.lines.filter((l) => l.newProduct).length;
      return t(
        `¿Registro la compra${input.supplier ? ` a ${input.supplier}` : ""}: ${input.lines.length} líneas${fresh ? ` (${fresh} productos nuevos)` : ""}, total ${total.toFixed(2)}?`,
        `Record the purchase${input.supplier ? ` from ${input.supplier}` : ""}: ${input.lines.length} lines${fresh ? ` (${fresh} new products)` : ""}, total ${total.toFixed(2)}?`,
      );
    },
  },
  async execute({ lines, ...header }) {
    return run(async () => {
      const purchase = await core().db.transaction(async (tx) => {
        const resolved: { variantId: string; quantity: number; unitCost: number }[] = [];
        for (const line of lines) {
          if (line.variantId) {
            resolved.push({ variantId: line.variantId, quantity: line.quantity, unitCost: line.unitCost });
          } else if (line.newProduct) {
            const { variantOptions, ...p } = line.newProduct;
            const product = await core().inventory.createProduct(
              { ...p, cost: line.unitCost, variants: variantOptions ? [{ options: variantOptions }] : undefined },
              tx,
            );
            resolved.push({ variantId: product.variants[0]!.id, quantity: line.quantity, unitCost: line.unitCost });
          } else {
            throw new Error("Each purchase line needs variantId or newProduct.");
          }
        }
        return core().inventory.recordPurchase({ ...header, lines: resolved }, tx);
      });
      return { purchase };
    });
  },
});

const void_purchase = defineTool({
  description: "Void a purchase that was recorded by mistake: stock goes back out and the expense is voided.",
  inputSchema: z.object({ purchaseId: z.string().uuid(), reason: z.string() }),
  approval: { request: always(), prompt: ({ input }) => t(`¿Anulo la compra? (${input.reason})`, `Void the purchase? (${input.reason})`) },
  async execute({ purchaseId, reason }) {
    return run(async () => ({ purchase: await core().inventory.voidPurchase(purchaseId, reason) }));
  },
});

const list_purchases = defineTool({
  description: "List recent purchases (invoices) with their lines.",
  inputSchema: z.object({ limit: z.number().int().min(1).max(30).optional() }),
  async execute({ limit }) {
    return plain({ purchases: await core().inventory.listPurchases({ limit: limit ?? 10 }) });
  },
});

const low_stock_report = defineTool({
  description: "List everything at or below its minimum stock (what to restock).",
  inputSchema: z.object({}),
  async execute() {
    return plain({ lowStock: await core().inventory.lowStock() });
  },
});

const tools = {
  search_products,
  list_inventory,
  create_products,
  add_product_variants,
  update_product,
  update_variant,
  adjust_stock,
  record_purchase,
  void_purchase,
  list_purchases,
  low_stock_report,
};

/** Solo si el módulo de inventario está activo. */
export default defineDynamic(async () => {
  const config = await core().setup.getBusiness();
  return config?.modules.includes("inventory") ? tools : null;
});
