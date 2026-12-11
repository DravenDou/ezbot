import { and, asc, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { inTx, type Db, type DbOrTx, type Tx } from "../../shared/db.ts";
import { DomainError, isUniqueViolation } from "../../shared/errors.ts";
import type { EventBus } from "../../shared/events.ts";
import { money, nonNegativeMoney, nonNegativeQty, positiveMoney, positiveQty, qty, round, toNullableNumber, toNumber } from "../../shared/numbers.ts";
import { matchListValue } from "../../shared/lists.ts";
import { localDateParts, normalize, sameText } from "../../shared/text.ts";
import type { Attributes, Category, SetupModule } from "../setup/index.ts";
import { products, purchaseLines, purchases, stockMovements, variants } from "./schema.ts";

export type VariantView = {
  id: string;
  sku: string;
  label: string;
  options: Record<string, string>;
  stock: number;
  /** Mínimo efectivo: el de la variante o, si no tiene, el de la categoría. */
  minStock: number;
  ownMinStock: number | null;
  cost: number | null;
  price: number | null;
  isLow: boolean;
};

export type ProductView = {
  id: string;
  name: string;
  category: { id: string; name: string };
  unit: string;
  attributes: Attributes;
  variants: VariantView[];
  totalStock: number;
  createdAt: Date;
};

export type VariantInput = {
  options?: Record<string, string>;
  stock?: number;
  cost?: number | null;
  price?: number | null;
  minStock?: number | null;
};

export type CreateProductInput = {
  name: string;
  /** id, clave o nombre de la categoría de inventario. */
  category: string;
  unit: string;
  attributes?: Record<string, unknown>;
  /** Sin variantes = una variante única con stock/costo/precio de nivel superior. */
  variants?: VariantInput[];
  stock?: number;
  cost?: number | null;
  price?: number | null;
  minStock?: number | null;
};

export type StockLine = { variantId: string; quantity: number };
export type StockRef = { type: "sale" | "purchase"; id: string };

export type LowStockItem = {
  variantId: string;
  productId: string;
  productName: string;
  variantLabel: string;
  stock: number;
  minStock: number;
  unit: string;
};

/** Qué precios cambiar y cómo. Sin categoría, texto ni ids: todo el catálogo. */
export type PriceChangeInput = {
  category?: string | null;
  /** Texto del nombre del producto (búsqueda por parecido). */
  query?: string | null;
  productIds?: string[];
  variantIds?: string[];
  /** price: sobre el precio actual. cost: sobre el costo (percent es el margen sobre el costo). */
  basis?: "price" | "cost";
  /** 10 = +10 %, -5 = -5 %. */
  percent?: number | null;
  /** Monto fijo que se suma (o resta) después del porcentaje. */
  amount?: number | null;
  /** Lleva el precio al múltiplo más cercano (0.5, 1, 0.1). */
  roundTo?: number | null;
};

export type PriceChangeLine = {
  variantId: string;
  product: string;
  /** null en los productos sin variantes. */
  variant: string | null;
  cost: number | null;
  oldPrice: number | null;
  newPrice: number;
};

export type PriceChangePlan = {
  lines: PriceChangeLine[];
  /** Variantes que no se pueden calcular (sin precio o sin costo). */
  skipped: { product: string; variant: string | null; reason: "no_price" | "no_cost" | "not_positive" }[];
  /** Cuántas quedan con el mismo precio. */
  unchanged: number;
};

/** Lo que el dueño vio y aprobó: cada variante con su precio de antes y el nuevo. */
export type ApprovedPriceLine = Pick<PriceChangeLine, "variantId" | "oldPrice" | "newPrice">;

function matchesApproved(plan: PriceChangePlan, approved: readonly ApprovedPriceLine[]): boolean {
  if (plan.lines.length !== approved.length) return false;
  const byVariant = new Map(approved.map((line) => [line.variantId, line]));
  return plan.lines.every((line) => {
    const seen = byVariant.get(line.variantId);
    return seen !== undefined && seen.oldPrice === line.oldPrice && seen.newPrice === line.newPrice;
  });
}

/** Aplica el cambio a un precio. null si no se puede (falta la base) o el resultado no es positivo. */
export function computePrice(base: number, change: Pick<PriceChangeInput, "percent" | "amount" | "roundTo">): number | null {
  let price = base * (1 + (change.percent ?? 0) / 100) + (change.amount ?? 0);
  const step = change.roundTo ?? 0;
  if (step > 0) price = Math.round(round(price / step, 6)) * step;
  price = round(price, 2);
  return price > 0 ? price : null;
}

export type ResolvedLine = {
  variantId: string;
  productId: string;
  productName: string;
  variantLabel: string;
  unit: string;
  quantity: number;
  price: number | null;
  cost: number | null;
  stockAfter: number;
};

type Deps = { db: Db; bus: EventBus; setup: SetupModule };

const SINGLE_LABEL = { es: "Única", en: "Default" } as const;

export function createInventoryModule({ db, bus, setup }: Deps) {
  async function categoryMap(tx: DbOrTx): Promise<Map<string, Category>> {
    return new Map((await setup.listCategories("inventory", tx)).map((c) => [c.id, c]));
  }

  function toVariantView(row: typeof variants.$inferSelect, category: Category | undefined): VariantView {
    const stock = toNumber(row.stock);
    const ownMinStock = toNullableNumber(row.minStock);
    const minStock = ownMinStock ?? category?.defaultMinStock ?? 0;
    return {
      id: row.id,
      sku: row.sku,
      label: row.label,
      options: row.options,
      stock,
      minStock,
      ownMinStock,
      cost: toNullableNumber(row.cost),
      price: toNullableNumber(row.price),
      isLow: minStock > 0 && stock <= minStock,
    };
  }

  async function buildViews(rows: (typeof products.$inferSelect)[], tx: DbOrTx): Promise<ProductView[]> {
    if (rows.length === 0) return [];
    const cats = await categoryMap(tx);
    const vrows = await tx
      .select()
      .from(variants)
      .where(inArray(variants.productId, rows.map((r) => r.id)))
      // Variantes creadas en una misma transacción comparten created_at: `seq` fija el orden de alta.
      .orderBy(asc(variants.createdAt), asc(variants.seq));
    return rows.map((p) => {
      const category = cats.get(p.categoryId);
      const vs = vrows.filter((v) => v.productId === p.id).map((v) => toVariantView(v, category));
      return {
        id: p.id,
        name: p.name,
        category: { id: p.categoryId, name: category?.name ?? "?" },
        unit: p.unit,
        attributes: p.attributes,
        variants: vs,
        totalStock: round(vs.reduce((acc, v) => acc + v.stock, 0), 3),
        createdAt: p.createdAt,
      };
    });
  }

  async function getProduct(id: string, tx: DbOrTx = db): Promise<ProductView> {
    const rows = await tx.select().from(products).where(eq(products.id, id));
    const [view] = await buildViews(rows, tx);
    if (!view) throw new DomainError("NOT_FOUND", "Product not found.", { id });
    return view;
  }

  async function getVariant(variantId: string, tx: DbOrTx = db): Promise<{ product: ProductView; variant: VariantView }> {
    const [row] = await tx.select({ productId: variants.productId }).from(variants).where(eq(variants.id, variantId));
    if (!row) throw new DomainError("NOT_FOUND", "Variant not found.", { variantId });
    const product = await getProduct(row.productId, tx);
    const variant = product.variants.find((v) => v.id === variantId)!;
    return { product, variant };
  }

  /**
   * Búsqueda aproximada con pg_trgm, en los dos sentidos:
   * - consulta corta con un error de tipeo dentro de un nombre largo: "martiyo" encuentra "Martillo de uña";
   * - frase larga que contiene el nombre: "vendí 2 latex blanco de 4 litros" encuentra "Látex blanco".
   */
  async function searchProducts(query: string, options: { limit?: number } = {}, tx: DbOrTx = db) {
    const q = query.trim();
    if (q.length === 0) return [];
    // word_similarity(a, b): cuánto se parece `a` a alguna parte de `b`. Se mide en ambos sentidos.
    const score = sql<number>`greatest(similarity(${products.name}, ${q}), word_similarity(${q}, ${products.name}), word_similarity(${products.name}, ${q}))`;
    // Columna a la izquierda de cada operador: `%` similitud, `%>` consulta dentro del nombre, `<%` nombre dentro de
    // la consulta. Ojo: el GIN products_name_trgm_idx solo sirve a `%`, `%>` e ilike; `<%` no es indexable, así que
    // con el OR completo Postgres hace seq scan (~20 ms por cada 1000 productos: aceptable para un catálogo pyme).
    const like = `%${q.replace(/[\\%_]/g, "\\$&")}%`;
    const rows = await tx
      .select({ product: products, score })
      .from(products)
      .where(
        and(
          eq(products.archived, false),
          sql`(${products.name} % ${q} or ${products.name} %> ${q} or ${products.name} <% ${q} or ${products.name} ilike ${like})`,
        ),
      )
      .orderBy(desc(score), asc(products.name))
      .limit(options.limit ?? 8);
    const views = await buildViews(rows.map((r) => r.product), tx);
    return views.map((view, i) => ({ ...view, score: round(Number(rows[i]!.score), 3) }));
  }

  async function listProducts(filter: { categoryId?: string; lowOnly?: boolean } = {}, tx: DbOrTx = db): Promise<ProductView[]> {
    const rows = await tx
      .select()
      .from(products)
      .where(and(eq(products.archived, false), filter.categoryId ? eq(products.categoryId, filter.categoryId) : undefined))
      .orderBy(asc(products.name));
    const views = await buildViews(rows, tx);
    return filter.lowOnly ? views.filter((p) => p.variants.some((v) => v.isLow)) : views;
  }

  async function createProduct(input: CreateProductInput, outerTx?: Tx): Promise<ProductView> {
    const name = input.name.trim();
    if (name.length === 0) throw new DomainError("VALIDATION", "Product name is required.");
    return inTx(db, outerTx, async (tx) => {
      const config = await setup.requireModule("inventory", tx);
      const category = await setup.resolveCategory("inventory", input.category, tx);
      const unit = await resolveUnit(input.unit, config.units, tx);

      const duplicate = await tx
        .select({ id: products.id })
        .from(products)
        .where(and(eq(products.archived, false), sql`lower(${products.name}) = lower(${name})`));
      if (duplicate.length > 0) {
        throw new DomainError("DUPLICATE", `Product "${name}" already exists. Add variants or stock to it instead.`, {
          productId: duplicate[0]!.id,
        });
      }

      const attributes = await setup.validateAttributes("product", input.attributes ?? {}, { tx });
      // El índice único products_name_active_uq cubre la carrera de dos altas simultáneas: el SELECT de arriba
      // no ve la fila sin confirmar de la otra transacción, pero el INSERT espera y descarta el duplicado.
      const [product] = await tx.insert(products).values({ name, categoryId: category.id, unit, attributes }).onConflictDoNothing().returning();
      if (!product) {
        const [existing] = await tx.select({ id: products.id }).from(products).where(and(eq(products.archived, false), sql`lower(${products.name}) = lower(${name})`));
        throw new DomainError("DUPLICATE", `Product "${name}" already exists. Add variants or stock to it instead.`, { productId: existing?.id });
      }

      const variantInputs: VariantInput[] =
        input.variants && input.variants.length > 0
          ? input.variants
          : [{ options: {}, stock: input.stock ?? 0, cost: input.cost ?? null, price: input.price ?? null, minStock: input.minStock ?? null }];
      // Valores de nivel superior como default para cada variante (el stock también: "10 de cada talla").
      const withDefaults = variantInputs.map((v) => ({
        ...v,
        stock: v.stock ?? input.stock ?? 0,
        cost: v.cost ?? input.cost ?? null,
        price: v.price ?? input.price ?? null,
        minStock: v.minStock ?? input.minStock ?? null,
      }));
      await insertVariants(tx, product, category, withDefaults, config.locale);

      const view = await getProduct(product.id, tx);
      await bus.publish(tx, "product.created", { productId: view.id, name: view.name, variantCount: view.variants.length });
      return view;
    });
  }

  async function addVariants(productId: string, inputs: VariantInput[], outerTx?: Tx): Promise<ProductView> {
    if (inputs.length === 0) throw new DomainError("VALIDATION", "At least one variant is required.");
    return inTx(db, outerTx, async (tx) => {
      const config = await setup.requireModule("inventory", tx);
      const [product] = await tx.select().from(products).where(eq(products.id, productId));
      if (!product) throw new DomainError("NOT_FOUND", "Product not found.", { productId });
      const category = await setup.getCategory(product.categoryId, tx);

      // Si el producto solo tenía la variante única vacía y NUNCA tuvo movimientos de stock, se reemplaza.
      // Si tuvo (una venta que la agotó, una compra anulada...) se conserva: borrarla arrasaría su historial
      // (stock_movements tiene ON DELETE CASCADE). Se bloquea para que nadie mueva stock mientras se decide.
      const existing = await tx.select().from(variants).where(eq(variants.productId, productId)).for("update");
      if (existing.length === 1 && Object.keys(existing[0]!.options).length === 0 && toNumber(existing[0]!.stock) === 0) {
        const [moved] = await tx.select({ id: stockMovements.id }).from(stockMovements).where(eq(stockMovements.variantId, existing[0]!.id)).limit(1);
        if (!moved) await tx.delete(variants).where(eq(variants.id, existing[0]!.id));
      }
      await insertVariants(tx, product, category, inputs, config.locale);
      const view = await getProduct(productId, tx);
      await bus.publish(tx, "product.updated", { productId, name: view.name, changes: { variantsAdded: inputs.length } });
      return view;
    });
  }

  async function updateProduct(
    productId: string,
    changes: { name?: string; category?: string; unit?: string; attributes?: Record<string, unknown> },
    outerTx?: Tx,
  ): Promise<ProductView> {
    return inTx(db, outerTx, async (tx) => {
      const config = await setup.requireModule("inventory", tx);
      const [current] = await tx.select().from(products).where(eq(products.id, productId));
      if (!current) throw new DomainError("NOT_FOUND", "Product not found.", { productId });
      const patch: Partial<typeof products.$inferInsert> = { updatedAt: new Date() };
      if (changes.name !== undefined) {
        const name = changes.name.trim();
        if (name.length === 0) throw new DomainError("VALIDATION", "Product name is required.");
        const duplicate = await tx
          .select({ id: products.id })
          .from(products)
          .where(and(ne(products.id, productId), eq(products.archived, false), sql`lower(${products.name}) = lower(${name})`));
        if (duplicate.length > 0) {
          throw new DomainError("DUPLICATE", `Product "${name}" already exists.`, { productId: duplicate[0]!.id });
        }
        patch.name = name;
      }
      if (changes.category !== undefined) patch.categoryId = (await setup.resolveCategory("inventory", changes.category, tx)).id;
      if (changes.unit !== undefined) patch.unit = await resolveUnit(changes.unit, config.units, tx);
      if (changes.attributes !== undefined) {
        const validated = await setup.validateAttributes("product", changes.attributes, { tx });
        patch.attributes = { ...current.attributes, ...validated };
      }
      try {
        await tx.update(products).set(patch).where(eq(products.id, productId));
      } catch (error) {
        // Dos renombres simultáneos al mismo nombre: gana el primero.
        if (patch.name !== undefined && isUniqueViolation(error, "products_name_active_uq")) {
          throw new DomainError("DUPLICATE", `Product "${patch.name}" already exists.`);
        }
        throw error;
      }
      const view = await getProduct(productId, tx);
      await bus.publish(tx, "product.updated", { productId, name: view.name, changes: { ...changes } });
      return view;
    });
  }

  async function updateVariant(
    variantId: string,
    changes: { price?: number | null; cost?: number | null; minStock?: number | null },
    outerTx?: Tx,
  ): Promise<ProductView> {
    return inTx(db, outerTx, async (tx) => {
      const { product, variant } = await getVariant(variantId, tx);
      const patch: Partial<typeof variants.$inferInsert> = {};
      if (changes.price !== undefined) patch.price = changes.price === null ? null : money(nonNegativeMoney(changes.price, "price"));
      if (changes.cost !== undefined) patch.cost = changes.cost === null ? null : money(nonNegativeMoney(changes.cost, "cost"));
      if (changes.minStock !== undefined) patch.minStock = changes.minStock === null ? null : qty(nonNegativeQty(changes.minStock, "minStock"));
      if (Object.keys(patch).length > 0) await tx.update(variants).set(patch).where(eq(variants.id, variant.id));
      // Un nuevo mínimo puede dejar la variante en (o fuera de) stock bajo.
      await refreshLowStockFlag(tx, variant.id);
      const view = await getProduct(product.id, tx);
      await bus.publish(tx, "product.updated", { productId: product.id, name: product.name, changes: { variant: variant.label, ...changes } });
      return view;
    });
  }

  /** Ajuste manual de stock (conteo, merma, corrección). Nunca deja stock negativo. */
  async function adjustStock(
    input: { variantId: string; delta?: number; setTo?: number; reason?: string | null },
    outerTx?: Tx,
  ): Promise<{ variant: VariantView; product: ProductView; lowStock: LowStockItem[] }> {
    if ((input.delta === undefined) === (input.setTo === undefined)) {
      throw new DomainError("VALIDATION", "Give either delta or setTo.");
    }
    return inTx(db, outerTx, async (tx) => {
      await setup.requireModule("inventory", tx);
      const [locked] = await tx.select().from(variants).where(eq(variants.id, input.variantId)).for("update");
      if (!locked) throw new DomainError("NOT_FOUND", "Variant not found.", { variantId: input.variantId });
      const current = toNumber(locked.stock);
      const delta = input.setTo !== undefined ? round(nonNegativeQty(input.setTo, "setTo") - current, 3) : round(input.delta!, 3);
      if (!Number.isFinite(delta)) throw new DomainError("VALIDATION", "delta must be a number.");
      if (current + delta < 0) {
        throw new DomainError("INSUFFICIENT_STOCK", "Stock cannot go below zero.", { available: current, requested: -delta });
      }
      const stockAfter = await applyMovement(tx, locked.id, delta, { kind: "adjustment", note: input.reason ?? null });
      const { product, variant } = await getVariant(locked.id, tx);
      await bus.publish(tx, "stock.adjusted", {
        variantId: variant.id,
        productName: product.name,
        variantLabel: variant.label,
        delta,
        stockAfter,
        reason: input.reason ?? null,
      });
      const lowStock = delta < 0 ? await checkLowStock(tx, [variant.id]) : [];
      return { variant, product, lowStock };
    });
  }

  /**
   * API para otros módulos (ventas). Descuenta stock de varias líneas de forma atómica.
   * Bloquea las filas, valida TODO antes de tocar nada y lanza INSUFFICIENT_STOCK con el detalle.
   */
  async function removeStock(tx: Tx, lines: StockLine[], ref: StockRef): Promise<{ lines: ResolvedLine[]; lowStock: LowStockItem[] }> {
    await setup.requireModule("inventory", tx);
    const merged = mergeLines(lines);
    const locked = await lockVariants(tx, merged.map((l) => l.variantId));

    const shortages = merged
      .map((l) => ({ line: l, row: locked.get(l.variantId)! }))
      .filter(({ line, row }) => toNumber(row.stock) < line.quantity);
    if (shortages.length > 0) {
      const details = await Promise.all(
        shortages.map(async ({ line, row }) => {
          const { product } = await getVariant(row.id, tx);
          return { productName: product.name, variantLabel: row.label, available: toNumber(row.stock), requested: line.quantity, unit: product.unit };
        }),
      );
      throw new DomainError("INSUFFICIENT_STOCK", "Not enough stock for this sale. The sale was not recorded.", { shortages: details });
    }

    const resolved: ResolvedLine[] = [];
    for (const line of lines) {
      const stockAfter = await applyMovement(tx, line.variantId, -line.quantity, { kind: ref.type, refType: ref.type, refId: ref.id });
      const { product, variant } = await getVariant(line.variantId, tx);
      resolved.push({
        variantId: variant.id,
        productId: product.id,
        productName: product.name,
        variantLabel: variant.label,
        unit: product.unit,
        quantity: line.quantity,
        price: variant.price,
        cost: variant.cost,
        stockAfter,
      });
    }
    const lowStock = await checkLowStock(tx, merged.map((l) => l.variantId));
    return { lines: resolved, lowStock };
  }

  /** API para otros módulos: revierte todos los movimientos de un documento (venta o compra anulada). */
  async function reverseRef(tx: Tx, ref: StockRef, note: string | null): Promise<void> {
    const movements = await tx
      .select()
      .from(stockMovements)
      .where(and(eq(stockMovements.refType, ref.type), eq(stockMovements.refId, ref.id), isNull(stockMovements.reversesId)));
    if (movements.length === 0) return;
    const locked = await lockVariants(tx, [...new Set(movements.map((m) => m.variantId))]);

    // Se acumula por variante: un documento con dos líneas de la misma variante (+3, +3) revierte -6 de una vez,
    // y comprobar cada movimiento por separado contra el mismo saldo dejaría pasar un stock negativo.
    const delta = new Map<string, number>();
    for (const m of movements) delta.set(m.variantId, round((delta.get(m.variantId) ?? 0) - toNumber(m.quantity), 3));
    const short = [...delta].filter(([variantId, d]) => round(toNumber(locked.get(variantId)!.stock) + d, 3) < 0);
    if (short.length > 0) {
      const shortages = await Promise.all(
        short.map(async ([variantId, d]) => {
          const { product, variant } = await getVariant(variantId, tx);
          return { variantId, productName: product.name, variantLabel: variant.label, available: toNumber(locked.get(variantId)!.stock), requested: -d, unit: product.unit };
        }),
      );
      // Misma forma que removeStock (`shortages`); además el primer faltante va en plano (variantId, available, requested).
      const { variantId, available, requested } = shortages[0]!;
      throw new DomainError("INSUFFICIENT_STOCK", "Cannot void: part of this stock was already used or sold. Nothing was changed.", {
        shortages,
        variantId,
        available,
        requested,
      });
    }
    for (const m of movements) {
      await applyMovement(tx, m.variantId, -toNumber(m.quantity), { kind: "reversal", refType: ref.type, refId: ref.id, reversesId: m.id, note });
    }
  }

  /** Compra de mercadería (factura): entra stock, actualiza costo y avisa a finanzas por evento. */
  async function recordPurchase(
    input: {
      supplier?: string | null;
      invoiceNumber?: string | null;
      occurredOn?: string | null;
      paymentMethod?: string | null;
      lines: { variantId: string; quantity: number; unitCost: number }[];
    },
    outerTx?: Tx,
  ) {
    if (input.lines.length === 0) throw new DomainError("VALIDATION", "A purchase needs at least one line.");
    // Cantidad y costo ya redondeados (3 y 2 decimales): lo validado es lo que se guarda.
    const lines = input.lines.map((l) => ({
      variantId: l.variantId,
      quantity: positiveQty(l.quantity, "Quantities"),
      unitCost: nonNegativeMoney(l.unitCost, "unitCost"),
    }));
    return inTx(db, outerTx, async (tx) => {
      const config = await setup.requireModule("inventory", tx);
      const occurredOn = input.occurredOn ?? localDateParts(new Date(), config.timezone).date;
      // El total es la suma de los totales de línea ya redondeados: cabecera y líneas siempre cuadran.
      const total = round(lines.reduce((acc, l) => acc + round(l.quantity * l.unitCost, 2), 0), 2);
      const paymentMethod = input.paymentMethod ? matchListValue(input.paymentMethod, config.paymentMethods, "payment method") : null;
      const [purchase] = await tx
        .insert(purchases)
        .values({
          supplier: input.supplier ?? null,
          invoiceNumber: input.invoiceNumber ?? null,
          occurredOn,
          paymentMethod,
          total: money(total),
        })
        .returning();

      await lockVariants(tx, [...new Set(lines.map((l) => l.variantId))]);
      let position = 0;
      for (const line of lines) {
        const { product, variant } = await getVariant(line.variantId, tx);
        await applyMovement(tx, line.variantId, line.quantity, { kind: "purchase", refType: "purchase", refId: purchase!.id });
        await tx.update(variants).set({ cost: money(line.unitCost) }).where(eq(variants.id, line.variantId));
        await tx.insert(purchaseLines).values({
          purchaseId: purchase!.id,
          variantId: line.variantId,
          productName: product.name,
          variantLabel: variant.label,
          quantity: qty(line.quantity),
          unitCost: money(line.unitCost),
          lineTotal: money(round(line.quantity * line.unitCost, 2)),
          position: position++,
        });
        await refreshLowStockFlag(tx, line.variantId);
      }

      await bus.publish(tx, "purchase.recorded", {
        purchaseId: purchase!.id,
        supplier: purchase!.supplier,
        total,
        lineCount: lines.length,
        occurredOn,
        paymentMethod,
      });
      return getPurchase(purchase!.id, tx);
    });
  }

  async function voidPurchase(purchaseId: string, reason: string | null, outerTx?: Tx) {
    return inTx(db, outerTx, async (tx) => {
      await setup.requireModule("inventory", tx);
      const [purchase] = await tx.select().from(purchases).where(eq(purchases.id, purchaseId)).for("update");
      if (!purchase) throw new DomainError("NOT_FOUND", "Purchase not found.", { purchaseId });
      if (purchase.status === "voided") throw new DomainError("ALREADY_VOIDED", "This purchase was already voided.");
      await reverseRef(tx, { type: "purchase", id: purchaseId }, reason);
      await tx.update(purchases).set({ status: "voided", voidReason: reason, voidedAt: new Date() }).where(eq(purchases.id, purchaseId));
      await bus.publish(tx, "purchase.voided", { purchaseId, total: toNumber(purchase.total), reason });
      return getPurchase(purchaseId, tx);
    });
  }

  async function getPurchase(purchaseId: string, tx: DbOrTx = db) {
    const [p] = await tx.select().from(purchases).where(eq(purchases.id, purchaseId));
    if (!p) throw new DomainError("NOT_FOUND", "Purchase not found.", { purchaseId });
    const lines = await tx.select().from(purchaseLines).where(eq(purchaseLines.purchaseId, purchaseId)).orderBy(asc(purchaseLines.position));
    return {
      id: p.id,
      number: p.number,
      supplier: p.supplier,
      invoiceNumber: p.invoiceNumber,
      occurredOn: p.occurredOn,
      paymentMethod: p.paymentMethod,
      total: toNumber(p.total),
      status: p.status as "active" | "voided",
      lines: lines.map((l) => ({
        variantId: l.variantId,
        productName: l.productName,
        variantLabel: l.variantLabel,
        quantity: toNumber(l.quantity),
        unitCost: toNumber(l.unitCost),
        lineTotal: toNumber(l.lineTotal),
      })),
    };
  }

  async function listPurchases(options: { limit?: number } = {}, tx: DbOrTx = db) {
    const rows = await tx.select({ id: purchases.id }).from(purchases).orderBy(desc(purchases.createdAt)).limit(options.limit ?? 20);
    return Promise.all(rows.map((r) => getPurchase(r.id, tx)));
  }

  async function lowStock(tx: DbOrTx = db): Promise<LowStockItem[]> {
    const list = await listProducts({}, tx);
    return list.flatMap((p) =>
      p.variants
        .filter((v) => v.isLow)
        .map((v) => ({ variantId: v.id, productId: p.id, productName: p.name, variantLabel: v.label, stock: v.stock, minStock: v.minStock, unit: p.unit })),
    );
  }

  async function summary(tx: DbOrTx = db) {
    const list = await listProducts({}, tx);
    const allVariants = list.flatMap((p) => p.variants);
    return {
      productCount: list.length,
      variantCount: allVariants.length,
      totalUnits: round(allVariants.reduce((a, v) => a + v.stock, 0), 3),
      valueAtCost: round(allVariants.reduce((a, v) => a + v.stock * (v.cost ?? 0), 0), 2),
      valueAtPrice: round(allVariants.reduce((a, v) => a + v.stock * (v.price ?? 0), 0), 2),
      lowStockCount: allVariants.filter((v) => v.isLow).length,
    };
  }

  // ---------- internos ----------

  async function insertVariants(
    tx: Tx,
    product: typeof products.$inferSelect,
    category: Category,
    inputs: VariantInput[],
    locale: "es" | "en",
  ) {
    for (const input of inputs) {
      const options = (await setup.validateAttributes("variant", input.options ?? {}, { category, tx })) as Record<string, string | number | boolean>;
      const stringOptions = Object.fromEntries(Object.entries(options).map(([k, v]) => [k, String(v)]));
      const label = Object.values(stringOptions).join(" / ") || SINGLE_LABEL[locale];
      const stock = nonNegativeQty(input.stock ?? 0, "stock");
      const [variant] = await tx
        .insert(variants)
        .values({
          productId: product.id,
          sku: await nextSku(tx, product.name),
          options: stringOptions,
          label,
          stock: "0",
          minStock: input.minStock === null || input.minStock === undefined ? null : qty(nonNegativeQty(input.minStock, "minStock")),
          cost: input.cost === null || input.cost === undefined ? null : money(nonNegativeMoney(input.cost, "cost")),
          price: input.price === null || input.price === undefined ? null : money(nonNegativeMoney(input.price, "price")),
        })
        .onConflictDoNothing()
        .returning();
      if (!variant) throw new DomainError("DUPLICATE", `Variant "${label}" already exists for "${product.name}".`);
      if (stock > 0) await applyMovement(tx, variant.id, stock, { kind: "initial" });
      await refreshLowStockFlag(tx, variant.id);
    }
  }

  async function applyMovement(
    tx: Tx,
    variantId: string,
    delta: number,
    meta: { kind: string; refType?: string; refId?: string; reversesId?: string; note?: string | null },
  ): Promise<number> {
    const [updated] = await tx
      .update(variants)
      .set({ stock: sql`${variants.stock} + ${qty(delta)}` })
      .where(eq(variants.id, variantId))
      .returning({ stock: variants.stock });
    const stockAfter = toNumber(updated!.stock);
    await tx.insert(stockMovements).values({
      variantId,
      kind: meta.kind,
      quantity: qty(delta),
      stockAfter: qty(stockAfter),
      refType: meta.refType ?? null,
      refId: meta.refId ?? null,
      reversesId: meta.reversesId ?? null,
      note: meta.note ?? null,
    });
    if (delta > 0) await refreshLowStockFlag(tx, variantId);
    return stockAfter;
  }

  /** Marca y anuncia (una sola vez) las variantes que quedaron en stock bajo. */
  async function checkLowStock(tx: Tx, variantIds: string[]): Promise<LowStockItem[]> {
    const items: LowStockItem[] = [];
    for (const id of new Set(variantIds)) {
      const { product, variant } = await getVariant(id, tx);
      if (!variant.isLow) continue;
      const item = { variantId: id, productId: product.id, productName: product.name, variantLabel: variant.label, stock: variant.stock, minStock: variant.minStock, unit: product.unit };
      items.push(item);
      const [row] = await tx.select({ alerted: variants.lowStockAlertedAt }).from(variants).where(eq(variants.id, id));
      if (row?.alerted) continue;
      await tx.update(variants).set({ lowStockAlertedAt: new Date() }).where(eq(variants.id, id));
      await bus.publish(tx, "stock.low", { variantId: id, productName: product.name, variantLabel: variant.label, stock: variant.stock, minStock: variant.minStock });
    }
    return items;
  }

  /** Si la variante ya no está baja, limpia la marca para que la próxima caída vuelva a avisar. */
  async function refreshLowStockFlag(tx: Tx, variantId: string) {
    const { variant } = await getVariant(variantId, tx);
    if (!variant.isLow) await tx.update(variants).set({ lowStockAlertedAt: null }).where(eq(variants.id, variantId));
  }

  /** Calcula el cambio de precios sin guardarlo (para mostrarlo antes de aplicarlo). */
  /**
   * Calcula el cambio sin guardarlo. Con `lock`, bloquea las variantes antes de leer sus precios (en orden de id,
   * como las ventas, para no cruzarse con ellas): otro cambio simultáneo espera y después calcula sobre los precios ya cambiados.
   */
  async function planPriceChange(input: PriceChangeInput, tx: DbOrTx = db, lock = false): Promise<PriceChangePlan> {
    if (!input.percent && !input.amount && !input.roundTo) throw new DomainError("VALIDATION", "Give a percent, an amount or a rounding step.");
    if (input.roundTo !== undefined && input.roundTo !== null && !(input.roundTo > 0)) throw new DomainError("VALIDATION", "roundTo must be positive.");
    const basis = input.basis ?? "price";
    const category = input.category ? await setup.resolveCategory("inventory", input.category, tx) : null;
    let productIds = input.productIds?.length ? input.productIds : null;
    if (input.query?.trim()) {
      // Solo coincidencias claras: un cambio en bloque no debe arrastrar productos parecidos por casualidad.
      const found = (await searchProducts(input.query, { limit: 60 }, tx)).filter((p) => p.score >= 0.4);
      const ids = found.map((p) => p.id);
      productIds = productIds ? productIds.filter((id) => ids.includes(id)) : ids;
      if (productIds.length === 0) throw new DomainError("NOT_FOUND", "No products match that name.", { query: input.query });
    }
    const where = and(
      eq(products.archived, false),
      category ? eq(products.categoryId, category.id) : undefined,
      productIds ? inArray(products.id, productIds) : undefined,
      input.variantIds?.length ? inArray(variants.id, input.variantIds) : undefined,
    );
    if (lock) {
      const matching = tx.select({ id: variants.id }).from(variants).innerJoin(products, eq(products.id, variants.productId)).where(where);
      await tx.select({ id: variants.id }).from(variants).where(inArray(variants.id, matching)).orderBy(asc(variants.id)).for("update");
    }
    const rows = await tx
      .select({ id: variants.id, product: products.name, label: variants.label, price: variants.price, cost: variants.cost })
      .from(variants)
      .innerJoin(products, eq(products.id, variants.productId))
      .where(where)
      .orderBy(asc(products.name), asc(variants.label));
    const plan: PriceChangePlan = { lines: [], skipped: [], unchanged: 0 };
    for (const r of rows) {
      const variant = r.label === SINGLE_LABEL.es || r.label === SINGLE_LABEL.en ? null : r.label;
      const oldPrice = toNullableNumber(r.price);
      const cost = toNullableNumber(r.cost);
      const base = basis === "cost" ? cost : oldPrice;
      if (base === null) {
        plan.skipped.push({ product: r.product, variant, reason: basis === "cost" ? "no_cost" : "no_price" });
        continue;
      }
      const newPrice = computePrice(base, input);
      if (newPrice === null) {
        plan.skipped.push({ product: r.product, variant, reason: "not_positive" });
        continue;
      }
      if (newPrice === oldPrice) {
        plan.unchanged++;
        continue;
      }
      plan.lines.push({ variantId: r.id, product: r.product, variant, cost, oldPrice, newPrice });
    }
    return plan;
  }

  /**
   * Aplica el cambio de precios de una vez: todo o nada.
   * Con `approved` (lo que el dueño vio en los botones), solo se aplica si el cálculo de ahora da exactamente eso;
   * si algún precio cambió mientras la aprobación esperaba, no cambia nada y devuelve STALE.
   */
  async function applyPriceChange(input: PriceChangeInput, approved?: readonly ApprovedPriceLine[], outerTx?: Tx): Promise<PriceChangePlan> {
    return inTx(db, outerTx, async (tx) => {
      await setup.requireModule("inventory", tx);
      const plan = await planPriceChange(input, tx, true);
      if (approved && !matchesApproved(plan, approved)) {
        throw new DomainError("STALE", "Prices changed after the user approved this change. Nothing was changed; show the new preview and ask again.");
      }
      if (plan.lines.length === 0) return plan;
      for (const line of plan.lines) await tx.update(variants).set({ price: money(line.newPrice) }).where(eq(variants.id, line.variantId));
      await bus.publish(tx, "prices.changed", {
        count: plan.lines.length,
        basis: input.basis ?? "price",
        percent: input.percent ?? null,
        amount: input.amount ?? null,
        roundTo: input.roundTo ?? null,
        scope: input.category ?? input.query ?? null,
      });
      return plan;
    });
  }

  async function lockVariants(tx: Tx, ids: string[]) {
    const rows = await tx.select().from(variants).where(inArray(variants.id, ids)).orderBy(asc(variants.id)).for("update");
    const map = new Map(rows.map((r) => [r.id, r]));
    const missing = ids.filter((id) => !map.has(id));
    if (missing.length > 0) throw new DomainError("NOT_FOUND", "Some variants do not exist.", { variantIds: missing });
    return map;
  }

  async function resolveUnit(unit: string, known: string[], tx: Tx): Promise<string> {
    const match = known.find((u) => sameText(u, unit));
    if (match) return match;
    const cleaned = unit.trim();
    if (cleaned.length === 0) throw new DomainError("VALIDATION", "Unit is required.", { units: known });
    await setup.addUnit(cleaned, tx);
    return cleaned;
  }

  async function nextSku(tx: Tx, name: string): Promise<string> {
    const prefix =
      normalize(name)
        .split(/[^a-z0-9]+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((w) => w.slice(0, 3))
        .join("")
        .toUpperCase() || "SKU";
    for (let i = 0; i < 5; i++) {
      const sku = `${prefix}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
      const taken = await tx.select({ id: variants.id }).from(variants).where(eq(variants.sku, sku));
      if (taken.length === 0) return sku;
    }
    return `${prefix}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  }

  return {
    searchProducts,
    listProducts,
    getProduct,
    getVariant,
    createProduct,
    addVariants,
    updateProduct,
    updateVariant,
    planPriceChange,
    applyPriceChange,
    adjustStock,
    recordPurchase,
    voidPurchase,
    getPurchase,
    listPurchases,
    lowStock,
    summary,
    /** Solo para otros módulos (ventas), siempre dentro de su transacción. */
    internal: { removeStock, reverseRef },
  };
}

export type InventoryModule = ReturnType<typeof createInventoryModule>;

function mergeLines(lines: StockLine[]): StockLine[] {
  const map = new Map<string, number>();
  for (const l of lines) {
    map.set(l.variantId, round((map.get(l.variantId) ?? 0) + positiveQty(l.quantity, "Quantities"), 3));
  }
  return [...map.entries()].map(([variantId, quantity]) => ({ variantId, quantity }));
}
