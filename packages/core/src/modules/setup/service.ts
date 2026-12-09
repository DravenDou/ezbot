import { and, asc, desc, eq, sql } from "drizzle-orm";
import { inTx, type Db, type DbOrTx, type Tx } from "../../shared/db.ts";
import { DomainError, isUniqueViolation } from "../../shared/errors.ts";
import type { EventBus } from "../../shared/events.ts";
import { nonNegativeQty, toNullableNumber } from "../../shared/numbers.ts";
import { isValidTimezone, normalize, sameText, slugify } from "../../shared/text.ts";
import { business, categories, fieldDefinitions, widgets } from "./schema.ts";
import {
  FINANCE_TEMPLATES,
  getTemplate,
  pick,
  type BusinessType,
  type CategoryModule,
  type FieldEntity,
  type FieldType,
  type Locale,
  type ModuleName,
  type TemplateCategory,
  type TemplateField,
} from "./templates/index.ts";

export type BusinessConfig = {
  name: string | null;
  type: BusinessType;
  locale: Locale;
  currency: string;
  timezone: string;
  modules: ModuleName[];
  financeProfile: "business" | "personal" | null;
  units: string[];
  paymentMethods: string[];
  dailySummaryHour: number;
  ownerChatId: string | null;
  lastSummaryOn: string | null;
  briefingHour: number;
  lastBriefingOn: string | null;
  configuredAt: Date;
};

/** Un widget enviado al chat y lo que necesita el bot para atender sus pedidos. */
export type WidgetRecord = {
  messageId: string;
  chatId: string;
  kind: string;
  data: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
};

export type Category = {
  id: string;
  module: CategoryModule;
  key: string | null;
  name: string;
  defaultMinStock: number | null;
  variantOptions: Record<string, string[]> | null;
  origin: "template" | "user";
};

export type FieldDefinition = {
  id: string;
  entity: FieldEntity;
  key: string;
  label: string;
  type: FieldType;
  options: string[];
  suggestions: string[];
  required: boolean;
  origin: "template" | "user";
};

export type Attributes = Record<string, string | number | boolean>;

export type ApplyTemplateInput = {
  type: BusinessType;
  locale: Locale;
  currency: string;
  timezone: string;
  name?: string | null;
  ownerChatId?: string | null;
  /** Claves de categorías de la plantilla que el usuario no quiere. */
  skipCategoryKeys?: string[];
  /** Categorías extra pedidas durante el onboarding. */
  extraCategories?: { module: CategoryModule; name: string; defaultMinStock?: number }[];
};

type Deps = { db: Db; bus: EventBus };

const GENERIC_UNITS: Record<Locale, string[]> = { es: ["unidad"], en: ["unit"] };

export function createSetupModule({ db, bus }: Deps) {
  async function getBusiness(tx: DbOrTx = db): Promise<BusinessConfig | null> {
    const [row] = await tx.select().from(business).where(eq(business.id, 1));
    if (!row) return null;
    return {
      name: row.name,
      type: row.type as BusinessType,
      locale: row.locale as Locale,
      currency: row.currency,
      timezone: row.timezone,
      modules: row.modules as ModuleName[],
      financeProfile: row.financeProfile as BusinessConfig["financeProfile"],
      units: row.units,
      paymentMethods: row.paymentMethods,
      dailySummaryHour: row.dailySummaryHour,
      ownerChatId: row.ownerChatId,
      lastSummaryOn: row.lastSummaryOn,
      briefingHour: row.briefingHour,
      lastBriefingOn: row.lastBriefingOn,
      configuredAt: row.configuredAt,
    };
  }

  async function requireBusiness(tx: DbOrTx = db): Promise<BusinessConfig> {
    const config = await getBusiness(tx);
    if (!config) throw new DomainError("NOT_CONFIGURED", "The business is not configured yet. Run the onboarding first.");
    return config;
  }

  async function requireModule(module: ModuleName, tx: DbOrTx = db): Promise<BusinessConfig> {
    const config = await requireBusiness(tx);
    if (!config.modules.includes(module)) {
      throw new DomainError("MODULE_INACTIVE", `The ${module} module is not active.`, { module, active: config.modules });
    }
    return config;
  }

  /** Vista previa legible de una plantilla, en el idioma pedido, para mostrar antes de confirmar. */
  function previewTemplate(type: BusinessType, locale: Locale) {
    const tpl = getTemplate(type);
    const finance = tpl.financeProfile ? FINANCE_TEMPLATES[tpl.financeProfile] : null;
    return {
      type: tpl.type,
      name: pick(tpl.name, locale),
      description: pick(tpl.description, locale),
      modules: tpl.modules,
      inventory: tpl.inventory
        ? {
            categories: tpl.inventory.categories.map((c) => ({
              key: c.key,
              name: pick(c.name, locale),
              defaultMinStock: c.defaultMinStock ?? null,
              variantOptions: c.variantOptions ?? null,
            })),
            productFields: tpl.inventory.productFields.map((f) => describeField(f, locale)),
            variantAxes: tpl.inventory.variantAxes.map((f) => describeField(f, locale)),
            units: tpl.inventory.units.map((u) => pick(u, locale)),
            examples: tpl.inventory.examples,
          }
        : null,
      finance: finance
        ? {
            profile: finance.profile,
            income: finance.income.map((c) => ({ key: c.key, name: pick(c.name, locale) })),
            expense: finance.expense.map((c) => ({ key: c.key, name: pick(c.name, locale) })),
            transactionFields: finance.transactionFields.map((f) => describeField(f, locale)),
          }
        : null,
      paymentMethods: tpl.paymentMethods.map((p) => pick(p, locale)),
    };
  }

  async function applyTemplate(input: ApplyTemplateInput, outerTx?: Tx): Promise<BusinessConfig> {
    const currency = input.currency.trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) throw new DomainError("VALIDATION", "Currency must be a 3-letter ISO code like USD.", { currency });
    if (!isValidTimezone(input.timezone)) throw new DomainError("VALIDATION", "Unknown IANA timezone.", { timezone: input.timezone });

    return inTx(db, outerTx, async (tx) => {
      if (await getBusiness(tx)) {
        throw new DomainError("ALREADY_CONFIGURED", "The business is already configured. Use settings, categories or fields to change it.");
      }
      const tpl = getTemplate(input.type);
      const finance = tpl.financeProfile ? FINANCE_TEMPLATES[tpl.financeProfile] : null;
      const locale = input.locale;
      const skip = new Set(input.skipCategoryKeys ?? []);

      await tx.insert(business).values({
        id: 1,
        name: input.name ?? null,
        type: tpl.type,
        locale,
        currency,
        timezone: input.timezone,
        modules: [...tpl.modules],
        financeProfile: tpl.financeProfile,
        units: tpl.inventory ? tpl.inventory.units.map((u) => pick(u, locale)) : [],
        paymentMethods: (finance?.paymentMethods ?? tpl.paymentMethods).map((p) => pick(p, locale)),
        ownerChatId: input.ownerChatId ?? null,
      });

      if (tpl.inventory) {
        await insertTemplateCategories(tx, "inventory", tpl.inventory.categories.filter((c) => !skip.has(c.key)), locale);
        await insertTemplateFields(tx, "product", tpl.inventory.productFields, locale);
        await insertTemplateFields(tx, "variant", tpl.inventory.variantAxes, locale);
      }
      if (finance) {
        await insertTemplateCategories(tx, "income", finance.income.filter((c) => !skip.has(c.key)), locale);
        await insertTemplateCategories(tx, "expense", finance.expense.filter((c) => !skip.has(c.key)), locale);
        await insertTemplateFields(tx, "transaction", finance.transactionFields, locale);
      }
      for (const extra of input.extraCategories ?? []) {
        const name = extra.name.trim();
        if (name.length === 0) throw new DomainError("VALIDATION", "Category name is required.");
        // Mismo contrato que createCategory: ve también las categorías de la plantilla recién insertadas.
        if (await findCategory(extra.module, name, tx)) {
          throw new DomainError("DUPLICATE", `Category "${name}" already exists.`, { module: extra.module, name });
        }
        const created = await insertCategory(tx, { module: extra.module, name, defaultMinStock: extra.defaultMinStock ?? null, origin: "user" });
        if (!created) throw new DomainError("DUPLICATE", `Category "${name}" already exists.`, { module: extra.module, name });
      }

      const config = await requireBusiness(tx);
      await bus.publish(tx, "business.configured", {
        businessType: config.type,
        modules: config.modules,
        currency: config.currency,
        timezone: config.timezone,
      });
      return config;
    });
  }

  async function updateSettings(
    changes: Partial<
      Pick<
        BusinessConfig,
        "name" | "currency" | "timezone" | "dailySummaryHour" | "briefingHour" | "ownerChatId" | "locale" | "lastSummaryOn" | "lastBriefingOn"
      >
    >,
    outerTx?: Tx,
  ): Promise<BusinessConfig> {
    if (changes.currency !== undefined) {
      changes.currency = changes.currency.trim().toUpperCase();
      if (!/^[A-Z]{3}$/.test(changes.currency)) throw new DomainError("VALIDATION", "Currency must be a 3-letter ISO code.");
    }
    if (changes.timezone !== undefined && !isValidTimezone(changes.timezone)) {
      throw new DomainError("VALIDATION", "Unknown IANA timezone.", { timezone: changes.timezone });
    }
    if (changes.dailySummaryHour !== undefined && (changes.dailySummaryHour < 0 || changes.dailySummaryHour > 23)) {
      throw new DomainError("VALIDATION", "dailySummaryHour must be between 0 and 23.");
    }
    if (changes.briefingHour !== undefined && (changes.briefingHour < 0 || changes.briefingHour > 23)) {
      throw new DomainError("VALIDATION", "briefingHour must be between 0 and 23.");
    }
    return inTx(db, outerTx, async (tx) => {
      await requireBusiness(tx);
      await tx.update(business).set({ ...changes, updatedAt: new Date() }).where(eq(business.id, 1));
      // ownerChatId, lastSummaryOn y lastBriefingOn son internos: no se anuncian en el feed.
      const { ownerChatId: _o, lastSummaryOn: _l, lastBriefingOn: _b, ...visible } = changes;
      if (Object.keys(visible).length > 0) await bus.publish(tx, "business.settings_updated", { changes: visible });
      return requireBusiness(tx);
    });
  }

  async function enableModule(module: ModuleName, outerTx?: Tx): Promise<BusinessConfig> {
    return inTx(db, outerTx, async (tx) => {
      const config = await requireBusiness(tx);
      if (config.modules.includes(module)) return config;
      const modules = new Set(config.modules);
      modules.add(module);
      // Ventas descuenta stock: necesita inventario.
      if (module === "sales") modules.add("inventory");

      const patch: Partial<typeof business.$inferInsert> = { modules: [...modules], updatedAt: new Date() };
      if (modules.has("inventory") && config.units.length === 0) patch.units = GENERIC_UNITS[config.locale];
      if (module === "finance" && !config.financeProfile) {
        const profile = config.type === "personal_finance" ? "personal" : "business";
        patch.financeProfile = profile;
        const finance = FINANCE_TEMPLATES[profile];
        await insertTemplateCategories(tx, "income", finance.income, config.locale);
        await insertTemplateCategories(tx, "expense", finance.expense, config.locale);
        await insertTemplateFields(tx, "transaction", finance.transactionFields, config.locale);
      }
      await tx.update(business).set(patch).where(eq(business.id, 1));
      for (const m of modules) if (!config.modules.includes(m)) await bus.publish(tx, "module.enabled", { module: m });
      return requireBusiness(tx);
    });
  }

  async function disableModule(module: ModuleName, outerTx?: Tx): Promise<BusinessConfig> {
    return inTx(db, outerTx, async (tx) => {
      const config = await requireBusiness(tx);
      if (!config.modules.includes(module)) return config;
      let modules = config.modules.filter((m) => m !== module);
      // Sin inventario no hay ventas.
      if (module === "inventory") modules = modules.filter((m) => m !== "sales");
      if (modules.length === 0) throw new DomainError("VALIDATION", "At least one module must stay active.");
      await tx.update(business).set({ modules, updatedAt: new Date() }).where(eq(business.id, 1));
      for (const m of config.modules) if (!modules.includes(m)) await bus.publish(tx, "module.disabled", { module: m });
      return requireBusiness(tx);
    });
  }

  async function listCategories(module?: CategoryModule, tx: DbOrTx = db): Promise<Category[]> {
    const rows = await tx
      .select()
      .from(categories)
      .where(module ? eq(categories.module, module) : undefined)
      // created_at es el now() de la transacción (igual en categorías creadas juntas): `seq` fija el orden de alta.
      .orderBy(asc(categories.module), asc(categories.createdAt), asc(categories.seq));
    return rows.map(mapCategory);
  }

  async function getCategory(id: string, tx: DbOrTx = db): Promise<Category> {
    const [row] = await tx.select().from(categories).where(eq(categories.id, id));
    if (!row) throw new DomainError("NOT_FOUND", "Category not found.", { id });
    return mapCategory(row);
  }

  /** Busca por id, clave o nombre (tolerante a acentos). */
  async function findCategory(module: CategoryModule, ref: string, tx: DbOrTx = db): Promise<Category | null> {
    const list = await listCategories(module, tx);
    return list.find((c) => c.id === ref || c.key === ref || sameText(c.name, ref)) ?? null;
  }

  async function resolveCategory(module: CategoryModule, ref: string, tx: DbOrTx = db): Promise<Category> {
    const found = await findCategory(module, ref, tx);
    if (!found) {
      const available = (await listCategories(module, tx)).map((c) => c.name);
      throw new DomainError("NOT_FOUND", `Category "${ref}" does not exist in ${module}.`, { category: ref, available });
    }
    return found;
  }

  async function createCategory(
    input: { module: CategoryModule; name: string; defaultMinStock?: number | null; variantOptions?: Record<string, string[]> | null },
    outerTx?: Tx,
  ): Promise<Category> {
    const name = input.name.trim();
    if (name.length === 0) throw new DomainError("VALIDATION", "Category name is required.");
    return inTx(db, outerTx, async (tx) => {
      await requireBusiness(tx);
      if (await findCategory(input.module, name, tx)) {
        throw new DomainError("DUPLICATE", `Category "${name}" already exists.`, { module: input.module, name });
      }
      const category = await insertCategory(tx, {
        module: input.module,
        name,
        defaultMinStock: input.defaultMinStock ?? null,
        variantOptions: input.variantOptions ?? null,
        origin: "user",
      });
      // null = otra transacción la creó a la vez (índice único module + lower(name)).
      if (!category) throw new DomainError("DUPLICATE", `Category "${name}" already exists.`, { module: input.module, name });
      await bus.publish(tx, "category.created", { categoryId: category.id, module: category.module, name: category.name });
      return category;
    });
  }

  /**
   * Busca una categoría de sistema por clave y la crea si falta (p. ej. "Ventas" en un negocio sin ella).
   * Idempotente bajo concurrencia: dos primeras ventas a la vez insertan con ON CONFLICT DO NOTHING
   * (el INSERT espera a la otra transacción) y la perdedora lee la fila que ya existe.
   */
  async function ensureSystemCategory(module: CategoryModule, key: string, tx: Tx): Promise<Category> {
    const existing = await findCategory(module, key, tx);
    if (existing) return existing;
    const config = await requireBusiness(tx);
    const all = [...FINANCE_TEMPLATES.business.income, ...FINANCE_TEMPLATES.business.expense];
    const tpl = all.find((c) => c.key === key);
    const name = tpl ? pick(tpl.name, config.locale) : key;
    const byName = await findCategory(module, name, tx);
    if (byName) return byName;
    const created = await insertCategory(tx, { module, key, name, defaultMinStock: null, origin: "template" });
    if (created) return created;
    // Perdió la carrera: la otra transacción ya confirmó (el INSERT esperó a que lo hiciera), así que se ve.
    const winner = (await findCategory(module, key, tx)) ?? (await findCategory(module, name, tx));
    if (!winner) throw new DomainError("DUPLICATE", `Category "${name}" already exists.`, { module, key });
    return winner;
  }

  async function updateCategory(
    id: string,
    changes: { name?: string; defaultMinStock?: number | null; variantOptions?: Record<string, string[]> | null },
    outerTx?: Tx,
  ): Promise<Category> {
    return inTx(db, outerTx, async (tx) => {
      const current = await getCategory(id, tx);
      const patch: Partial<typeof categories.$inferInsert> = {};
      if (changes.name !== undefined) {
        const name = changes.name.trim();
        if (name.length === 0) throw new DomainError("VALIDATION", "Category name is required.");
        // Mismo criterio que createCategory (sin mayúsculas ni acentos); renombrarse a sí misma con otra grafía vale.
        const clash = (await listCategories(current.module, tx)).find((c) => c.id !== current.id && sameText(c.name, name));
        if (clash) throw new DomainError("DUPLICATE", `Category "${name}" already exists.`, { module: current.module, name });
        patch.name = name;
      }
      if (changes.defaultMinStock !== undefined) {
        patch.defaultMinStock = changes.defaultMinStock === null ? null : String(nonNegativeQty(changes.defaultMinStock, "defaultMinStock"));
      }
      if (changes.variantOptions !== undefined) patch.variantOptions = changes.variantOptions;
      if (Object.keys(patch).length === 0) return current;
      try {
        await tx.update(categories).set(patch).where(eq(categories.id, current.id));
      } catch (error) {
        // Dos renombres simultáneos al mismo nombre: gana el primero.
        if (patch.name !== undefined && isUniqueViolation(error, "categories_module_name_uq")) {
          throw new DomainError("DUPLICATE", `Category "${patch.name}" already exists.`, { module: current.module, name: patch.name });
        }
        throw error;
      }
      const updated = await getCategory(id, tx);
      await bus.publish(tx, "category.updated", { categoryId: updated.id, module: updated.module, name: updated.name, changes: { ...changes } });
      return updated;
    });
  }

  async function listFields(entity?: FieldEntity, tx: DbOrTx = db): Promise<FieldDefinition[]> {
    const rows = await tx
      .select()
      .from(fieldDefinitions)
      .where(entity ? eq(fieldDefinitions.entity, entity) : undefined)
      .orderBy(asc(fieldDefinitions.entity), asc(fieldDefinitions.position), asc(fieldDefinitions.createdAt));
    return rows.map(mapField);
  }

  async function addField(
    input: { entity: FieldEntity; label: string; type: FieldType; options?: string[]; required?: boolean },
    outerTx?: Tx,
  ): Promise<FieldDefinition> {
    const label = input.label.trim();
    if (label.length === 0) throw new DomainError("VALIDATION", "Field label is required.");
    const options = dedupe(input.options ?? []);
    if (input.type === "select" && options.length === 0) {
      throw new DomainError("VALIDATION", "A select field needs at least one option.");
    }
    return inTx(db, outerTx, async (tx) => {
      const config = await requireBusiness(tx);
      if (input.entity === "transaction" && !config.modules.includes("finance")) {
        throw new DomainError("MODULE_INACTIVE", "Transaction fields need the finance module.", { module: "finance" });
      }
      if ((input.entity === "product" || input.entity === "variant") && !config.modules.includes("inventory")) {
        throw new DomainError("MODULE_INACTIVE", "Product fields need the inventory module.", { module: "inventory" });
      }
      const existing = await listFields(input.entity, tx);
      const key = slugify(label);
      if (existing.some((f) => f.key === key || sameText(f.label, label))) {
        throw new DomainError("DUPLICATE", `Field "${label}" already exists.`, { entity: input.entity, key });
      }
      const [row] = await tx
        .insert(fieldDefinitions)
        .values({
          entity: input.entity,
          key,
          label,
          type: input.type,
          options,
          required: input.required ?? false,
          origin: "user",
          position: existing.length,
        })
        .returning();
      const field = mapField(row!);
      await bus.publish(tx, "field.added", { fieldId: field.id, entity: field.entity, key: field.key, label: field.label, type: field.type });
      return field;
    });
  }

  async function addFieldOption(entity: FieldEntity, fieldKey: string, option: string, outerTx?: Tx): Promise<FieldDefinition> {
    return inTx(db, outerTx, async (tx) => {
      const field = (await listFields(entity, tx)).find((f) => f.key === fieldKey || sameText(f.label, fieldKey));
      if (!field) throw new DomainError("NOT_FOUND", `Field "${fieldKey}" not found.`, { entity });
      if (field.type !== "select") throw new DomainError("VALIDATION", "Only select fields have options.");
      if (option.trim().length === 0) throw new DomainError("VALIDATION", "Option is required.");
      const options = dedupe([...field.options, option.trim()]);
      // Una opción repetida (mismo texto sin mayúsculas ni acentos) no cambia nada ni genera evento.
      if (options.length === field.options.length) return field;
      await tx.update(fieldDefinitions).set({ options }).where(eq(fieldDefinitions.id, field.id));
      await bus.publish(tx, "field.option_added", { fieldId: field.id, entity: field.entity, key: field.key, option: options[options.length - 1]! });
      return { ...field, options };
    });
  }

  async function addListValue(list: "units" | "paymentMethods", value: string, outerTx?: Tx): Promise<BusinessConfig> {
    return inTx(db, outerTx, async (tx) => {
      const config = await requireBusiness(tx);
      if (value.trim().length === 0) throw new DomainError("VALIDATION", list === "units" ? "Unit is required." : "Payment method is required.");
      const next = dedupe([...config[list], value.trim()]);
      if (next.length === config[list].length) return config;
      await tx.update(business).set({ [list]: next, updatedAt: new Date() }).where(eq(business.id, 1));
      await bus.publish(tx, "business.settings_updated", { changes: { [list]: next } });
      return requireBusiness(tx);
    });
  }

  /**
   * Valida atributos dinámicos contra las definiciones de campos. Devuelve los valores
   * normalizados (opción canónica, números, booleanos, fechas ISO). Lanza VALIDATION con
   * la lista de campos y opciones válidas para que el agente pueda corregir.
   */
  async function validateAttributes(
    entity: FieldEntity,
    attrs: Record<string, unknown>,
    options: { category?: Category | null; tx?: DbOrTx } = {},
  ): Promise<Attributes> {
    const fields = await listFields(entity, options.tx ?? db);
    const out: Attributes = {};
    const errors: string[] = [];

    for (const [rawKey, rawValue] of Object.entries(attrs)) {
      if (rawValue === null || rawValue === undefined || rawValue === "") continue;
      const field = fields.find((f) => f.key === rawKey || sameText(f.label, rawKey) || f.key === slugify(rawKey));
      if (!field) {
        errors.push(`Unknown field "${rawKey}".`);
        continue;
      }
      const categoryOptions = options.category?.variantOptions?.[field.key];
      const allowed = categoryOptions && categoryOptions.length > 0 ? categoryOptions : field.options;
      const value = coerce(field, rawValue, allowed);
      if (value.ok) out[field.key] = value.value;
      else errors.push(value.error);
    }
    for (const field of fields) {
      if (field.required && out[field.key] === undefined) errors.push(`Field "${field.label}" is required.`);
    }
    if (errors.length > 0) {
      throw new DomainError("VALIDATION", errors.join(" "), {
        entity,
        fields: fields.map((f) => ({ key: f.key, label: f.label, type: f.type, options: f.options })),
        categoryOptions: options.category?.variantOptions ?? null,
      });
    }
    return out;
  }

  /** Todo lo que define "cómo está configurado" el negocio: lo usan el agente y el dashboard. */
  async function getSnapshot(tx: DbOrTx = db) {
    const config = await getBusiness(tx);
    if (!config) return null;
    return { business: config, categories: await listCategories(undefined, tx), fields: await listFields(undefined, tx) };
  }

  // ---------- helpers internos ----------

  async function insertCategory(
    tx: Tx,
    input: {
      module: CategoryModule;
      key?: string | null;
      name: string;
      defaultMinStock: number | null;
      variantOptions?: Record<string, string[]> | null;
      origin: "template" | "user";
    },
  ): Promise<Category | null> {
    const [row] = await tx
      .insert(categories)
      .values({
        module: input.module,
        key: input.key ?? null,
        name: input.name,
        defaultMinStock: input.defaultMinStock === null ? null : String(nonNegativeQty(input.defaultMinStock, "defaultMinStock")),
        variantOptions: input.variantOptions ?? null,
        origin: input.origin,
      })
      // Con el índice único (module + lower(name), module + key) un choque no lanza: devuelve null.
      .onConflictDoNothing()
      .returning();
    return row ? mapCategory(row) : null;
  }

  async function insertTemplateCategories(tx: Tx, module: CategoryModule, list: TemplateCategory[], locale: Locale) {
    for (const c of list) {
      const exists = await tx
        .select({ id: categories.id })
        .from(categories)
        .where(and(eq(categories.module, module), sql`(${categories.key} = ${c.key} or lower(${categories.name}) = lower(${pick(c.name, locale)}))`));
      if (exists.length > 0) continue;
      await insertCategory(tx, {
        module,
        key: c.key,
        name: pick(c.name, locale),
        defaultMinStock: c.defaultMinStock ?? null,
        variantOptions: c.variantOptions ?? null,
        origin: "template",
      });
    }
  }

  async function insertTemplateFields(tx: Tx, entity: FieldEntity, list: TemplateField[], locale: Locale) {
    let position = (await listFields(entity, tx)).length;
    for (const f of list) {
      const exists = await tx
        .select({ id: fieldDefinitions.id })
        .from(fieldDefinitions)
        .where(and(eq(fieldDefinitions.entity, entity), eq(fieldDefinitions.key, f.key)));
      if (exists.length > 0) continue;
      await tx.insert(fieldDefinitions).values({
        entity,
        key: f.key,
        label: pick(f.label, locale),
        type: f.type,
        options: (f.options ?? []).map((o) => pick(o, locale)),
        suggestions: (f.suggestions ?? []).map((o) => pick(o, locale)),
        required: f.required ?? false,
        origin: "template",
        position: position++,
      });
    }
  }

  /** Guarda (o reemplaza) lo que muestra un widget del chat. */
  async function saveWidget(input: { messageId: string; chatId: string; kind: string; data?: Record<string, unknown> }, tx: DbOrTx = db) {
    const now = new Date();
    await tx
      .insert(widgets)
      .values({ messageId: input.messageId, chatId: input.chatId, kind: input.kind, data: input.data ?? {}, updatedAt: now })
      .onConflictDoUpdate({ target: [widgets.chatId, widgets.messageId], set: { kind: input.kind, data: input.data ?? {}, createdAt: now, updatedAt: now } });
  }

  async function getWidget(chatId: string, messageId: string, tx: DbOrTx = db): Promise<WidgetRecord | null> {
    const [row] = await tx
      .select()
      .from(widgets)
      .where(and(eq(widgets.chatId, chatId), eq(widgets.messageId, messageId)));
    return row ?? null;
  }

  /** El widget más reciente de un tipo en un chat (por ejemplo el panel fijado). */
  async function latestWidget(chatId: string, kind: string, tx: DbOrTx = db): Promise<WidgetRecord | null> {
    const [row] = await tx
      .select()
      .from(widgets)
      .where(and(eq(widgets.chatId, chatId), eq(widgets.kind, kind)))
      .orderBy(desc(widgets.createdAt))
      .limit(1);
    return row ?? null;
  }

  /** El widget más reciente de un tipo en cada chat (el panel de cada usuario permitido). */
  async function latestWidgets(kind: string, tx: DbOrTx = db): Promise<WidgetRecord[]> {
    return tx
      .selectDistinctOn([widgets.chatId])
      .from(widgets)
      .where(eq(widgets.kind, kind))
      .orderBy(widgets.chatId, desc(widgets.createdAt));
  }

  async function deleteWidget(chatId: string, messageId: string, tx: DbOrTx = db) {
    await tx.delete(widgets).where(and(eq(widgets.chatId, chatId), eq(widgets.messageId, messageId)));
  }

  return {
    getBusiness,
    requireBusiness,
    saveWidget,
    getWidget,
    latestWidget,
    latestWidgets,
    deleteWidget,
    requireModule,
    previewTemplate,
    applyTemplate,
    updateSettings,
    enableModule,
    disableModule,
    listCategories,
    getCategory,
    findCategory,
    resolveCategory,
    createCategory,
    updateCategory,
    ensureSystemCategory,
    listFields,
    addField,
    addFieldOption,
    addUnit: (unit: string, tx?: Tx) => addListValue("units", unit, tx),
    addPaymentMethod: (method: string, tx?: Tx) => addListValue("paymentMethods", method, tx),
    validateAttributes,
    getSnapshot,
  };
}

export type SetupModule = ReturnType<typeof createSetupModule>;

function describeField(f: TemplateField, locale: Locale) {
  return {
    key: f.key,
    label: pick(f.label, locale),
    type: f.type,
    options: (f.options ?? []).map((o) => pick(o, locale)),
    suggestions: (f.suggestions ?? []).map((o) => pick(o, locale)),
  };
}

function mapCategory(row: typeof categories.$inferSelect): Category {
  return {
    id: row.id,
    module: row.module as CategoryModule,
    key: row.key,
    name: row.name,
    defaultMinStock: toNullableNumber(row.defaultMinStock),
    variantOptions: row.variantOptions ?? null,
    origin: row.origin as Category["origin"],
  };
}

function mapField(row: typeof fieldDefinitions.$inferSelect): FieldDefinition {
  return {
    id: row.id,
    entity: row.entity as FieldEntity,
    key: row.key,
    label: row.label,
    type: row.type as FieldType,
    options: row.options,
    suggestions: row.suggestions,
    required: row.required,
    origin: row.origin as FieldDefinition["origin"],
  };
}

function dedupe(values: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of values) {
    const k = normalize(v);
    if (k.length === 0 || seen.has(k)) continue;
    seen.add(k);
    out.push(v.trim());
  }
  return out;
}

type Coerced = { ok: true; value: string | number | boolean } | { ok: false; error: string };

function coerce(field: FieldDefinition, raw: unknown, allowed: string[]): Coerced {
  switch (field.type) {
    case "text":
      return { ok: true, value: String(raw).trim() };
    case "number": {
      const n = typeof raw === "number" ? raw : Number(String(raw).replace(",", "."));
      return Number.isFinite(n) ? { ok: true, value: n } : { ok: false, error: `"${field.label}" must be a number.` };
    }
    case "boolean": {
      if (typeof raw === "boolean") return { ok: true, value: raw };
      const s = normalize(String(raw));
      if (["true", "si", "yes", "1"].includes(s)) return { ok: true, value: true };
      if (["false", "no", "0"].includes(s)) return { ok: true, value: false };
      return { ok: false, error: `"${field.label}" must be yes or no.` };
    }
    case "date": {
      const s = String(raw).trim();
      return /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s))
        ? { ok: true, value: s }
        : { ok: false, error: `"${field.label}" must be a date YYYY-MM-DD.` };
    }
    case "select": {
      const s = String(raw).trim();
      if (allowed.length === 0) return { ok: true, value: s };
      const match = allowed.find((o) => sameText(o, s));
      return match ? { ok: true, value: match } : { ok: false, error: `"${field.label}" must be one of: ${allowed.join(", ")}.` };
    }
  }
}
