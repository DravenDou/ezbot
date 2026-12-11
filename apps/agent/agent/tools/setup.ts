import { BUSINESS_TYPES, CATEGORY_MODULES, FIELD_ENTITIES, FIELD_TYPES, MODULES, listTemplates, pick } from "@eveproy/core";
import { defineDynamic, defineTool } from "eve/tools";
import { always } from "eve/tools/approval";
import { z } from "zod";
import { core } from "../lib/core.ts";
import { t } from "../lib/locale.ts";
import { plain, run } from "../lib/result.ts";

const localeSchema = z.enum(["es", "en"]).describe("Language the user is writing in: es or en.");

// ---------- Onboarding (negocio sin configurar) ----------

const list_business_templates = defineTool({
  description: "List the business templates available for onboarding (hardware store, clothing store, personal finances, business finances).",
  inputSchema: z.object({ locale: localeSchema }),
  async execute({ locale }) {
    return {
      templates: listTemplates().map((tpl) => ({
        type: tpl.type,
        name: pick(tpl.name, locale),
        description: pick(tpl.description, locale),
        modules: tpl.modules,
      })),
    };
  },
});

const preview_business_template = defineTool({
  description:
    "Show everything a template will set up (modules, categories with default minimum stock, product fields, variant axes, units, finance categories, payment methods) so the user can review it before confirming.",
  inputSchema: z.object({ type: z.enum(BUSINESS_TYPES), locale: localeSchema }),
  async execute({ type, locale }) {
    return plain(core().setup.previewTemplate(type, locale));
  },
});

const apply_business_template = defineTool({
  description:
    "Configure the business from a template. Call only after the user reviewed the preview and chose currency and timezone. Use skipCategoryKeys for template categories they don't want and extraCategories for new ones they asked for.",
  inputSchema: z.object({
    type: z.enum(BUSINESS_TYPES),
    locale: localeSchema,
    currency: z.string().length(3).describe("ISO 4217 code, e.g. USD, MXN, BOB."),
    timezone: z.string().describe("IANA timezone, e.g. America/La_Paz."),
    name: z.string().optional().describe("Business name, if the user gave one."),
    skipCategoryKeys: z.array(z.string()).optional(),
    extraCategories: z
      .array(z.object({ module: z.enum(CATEGORY_MODULES), name: z.string(), defaultMinStock: z.number().nonnegative().optional() }))
      .optional(),
  }),
  approval: {
    request: always(),
    prompt: ({ input }) => {
      const tpl = listTemplates().find((x) => x.type === input.type);
      const name = tpl ? pick(tpl.name, input.locale) : input.type;
      const currency = input.currency.toUpperCase();
      if (input.name) {
        return input.locale === "es"
          ? `¿Armo "${input.name}" como ${name} en ${currency} (${input.timezone})?`
          : `Set up "${input.name}" as ${name} in ${currency} (${input.timezone})?`;
      }
      return input.locale === "es"
        ? `¿Armo tu negocio como "${name}" en ${currency} (${input.timezone})?`
        : `Set up your business as "${name}" in ${currency} (${input.timezone})?`;
    },
  },
  async execute(input, ctx) {
    const chatId = typeof ctx.channel.metadata.chatId === "string" ? ctx.channel.metadata.chatId : null;
    return run(async () => ({ business: await core().setup.applyTemplate({ ...input, ownerChatId: chatId }) }));
  },
});

// ---------- Personalización (negocio configurado) ----------

const get_business_setup = defineTool({
  description: "Get the full current configuration: business settings, active modules, categories and custom fields.",
  inputSchema: z.object({}),
  async execute() {
    return plain({ setup: await core().setup.getSnapshot() });
  },
});

const update_business_settings = defineTool({
  description: "Change business settings: name, currency, timezone, the hour (0-23, local) of the end-of-day summary, or the hour of the morning briefing.",
  inputSchema: z.object({
    name: z.string().optional(),
    currency: z.string().length(3).optional(),
    timezone: z.string().optional(),
    dailySummaryHour: z.number().int().min(0).max(23).optional(),
    briefingHour: z.number().int().min(0).max(23).optional(),
  }),
  async execute(changes) {
    return run(async () => ({ business: await core().setup.updateSettings(changes) }));
  },
});

const create_category = defineTool({
  description:
    "Create a new category. module: inventory (products), income or expense (finance). For clothing, sizeOptions sets the allowed sizes of the category.",
  inputSchema: z.object({
    module: z.enum(CATEGORY_MODULES),
    name: z.string().min(1),
    defaultMinStock: z.number().nonnegative().optional().describe("Inventory only: low-stock threshold for its products."),
    sizeOptions: z.array(z.string()).optional(),
  }),
  approval: {
    request: always(),
    prompt: ({ input }) => t(`¿Creo la categoría "${input.name}"?`, `Create the category "${input.name}"?`),
  },
  async execute({ module, name, defaultMinStock, sizeOptions }) {
    return run(async () => ({
      category: await core().setup.createCategory({
        module,
        name,
        defaultMinStock: defaultMinStock ?? null,
        variantOptions: sizeOptions && sizeOptions.length > 0 ? { size: sizeOptions } : null,
      }),
    }));
  },
});

const update_category = defineTool({
  description: "Rename a category or change its default minimum stock.",
  inputSchema: z.object({
    module: z.enum(CATEGORY_MODULES),
    category: z.string().describe("Category id or name."),
    name: z.string().optional(),
    defaultMinStock: z.number().nonnegative().nullable().optional(),
  }),
  async execute({ module, category, ...changes }) {
    return run(async () => {
      const found = await core().setup.resolveCategory(module, category);
      return { category: await core().setup.updateCategory(found.id, changes) };
    });
  },
});

const FIELD_TYPE_LABELS: Record<(typeof FIELD_TYPES)[number], { es: string; en: string }> = {
  text: { es: "texto", en: "text" },
  number: { es: "número", en: "number" },
  date: { es: "fecha", en: "date" },
  select: { es: "lista de opciones", en: "choice list" },
  boolean: { es: "sí/no", en: "yes/no" },
};

const FIELD_ENTITY_LABELS: Record<(typeof FIELD_ENTITIES)[number], { es: string; en: string }> = {
  product: { es: "a los productos", en: "to products" },
  variant: { es: "como variante de los productos", en: "as a product variant" },
  transaction: { es: "a los ingresos y gastos", en: "to income and expenses" },
};

const add_custom_field = defineTool({
  description:
    "Add a new field to products, variant axes or finance transactions (e.g. 'Proveedor', 'Fecha de vencimiento'). Types: text, number, date, select (needs options), boolean.",
  inputSchema: z.object({
    entity: z.enum(FIELD_ENTITIES).describe("product, variant (a new variant axis) or transaction."),
    label: z.string().min(1),
    type: z.enum(FIELD_TYPES),
    options: z.array(z.string()).optional().describe("Required for select."),
  }),
  approval: {
    request: always(),
    prompt: ({ input }) => {
      const type = FIELD_TYPE_LABELS[input.type];
      const entity = FIELD_ENTITY_LABELS[input.entity];
      const options = input.options?.length ? `: ${input.options.join(", ")}` : "";
      return t(
        `¿Agrego el campo "${input.label}" (${type.es}${options}) ${entity.es}?`,
        `Add the field "${input.label}" (${type.en}${options}) ${entity.en}?`,
      );
    },
  },
  async execute(input) {
    return run(async () => ({ field: await core().setup.addField(input) }));
  },
});

const add_field_option = defineTool({
  description: "Add an option to an existing select field (e.g. a new material).",
  inputSchema: z.object({ entity: z.enum(FIELD_ENTITIES), field: z.string().describe("Field key or label."), option: z.string().min(1) }),
  async execute({ entity, field, option }) {
    return run(async () => ({ field: await core().setup.addFieldOption(entity, field, option) }));
  },
});

const add_list_value = defineTool({
  description: "Add a unit of measure (e.g. 'docena') or a payment method (e.g. 'Yape').",
  inputSchema: z.object({ list: z.enum(["unit", "payment_method"]), value: z.string().min(1) }),
  async execute({ list, value }) {
    return run(async () => ({
      business: list === "unit" ? await core().setup.addUnit(value) : await core().setup.addPaymentMethod(value),
    }));
  },
});

const set_module = defineTool({
  description: "Turn a module on or off (inventory, sales, finance). Sales needs inventory. New tools appear right after enabling.",
  inputSchema: z.object({ module: z.enum(MODULES), enabled: z.boolean() }),
  approval: {
    request: always(),
    prompt: ({ input }) =>
      input.enabled ? t(`¿Activo el módulo ${input.module}?`, `Enable the ${input.module} module?`) : t(`¿Desactivo el módulo ${input.module}?`, `Disable the ${input.module} module?`),
  },
  async execute({ module, enabled }) {
    return run(async () => ({
      business: enabled ? await core().setup.enableModule(module) : await core().setup.disableModule(module),
    }));
  },
});

const onboardingTools = { list_business_templates, preview_business_template, apply_business_template };
const configuredTools = {
  get_business_setup,
  update_business_settings,
  create_category,
  update_category,
  add_custom_field,
  add_field_option,
  add_list_value,
  set_module,
};

export type SetupTools = typeof onboardingTools & typeof configuredTools;

/** Sin configurar: solo onboarding. Configurado: herramientas de personalización. */
export default defineDynamic(async () => {
  const configured = await core().setup.getBusiness();
  return configured ? configuredTools : onboardingTools;
});
