import { z } from "zod";

export const LOCALES = ["es", "en"] as const;
export type Locale = (typeof LOCALES)[number];

export const MODULES = ["inventory", "sales", "finance"] as const;
export type ModuleName = (typeof MODULES)[number];

export const BUSINESS_TYPES = ["hardware_store", "clothing_store", "personal_finance", "business_finance"] as const;
export type BusinessType = (typeof BUSINESS_TYPES)[number];

export const FIELD_TYPES = ["text", "number", "date", "select", "boolean"] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

/** Entidades que aceptan campos dinámicos. `variant` = ejes de variante (talla, color, medida). */
export const FIELD_ENTITIES = ["product", "variant", "transaction"] as const;
export type FieldEntity = (typeof FIELD_ENTITIES)[number];

export const CATEGORY_MODULES = ["inventory", "income", "expense"] as const;
export type CategoryModule = (typeof CATEGORY_MODULES)[number];

export const FINANCE_PROFILES = ["business", "personal"] as const;
export type FinanceProfile = (typeof FINANCE_PROFILES)[number];

const i18n = z.object({ es: z.string().min(1), en: z.string().min(1) });
export type I18n = z.infer<typeof i18n>;

const templateField = z.object({
  key: z.string().regex(/^[a-z][a-z0-9_]*$/),
  label: i18n,
  type: z.enum(FIELD_TYPES),
  options: z.array(i18n).optional(),
  /** Para `text`: sugerencias que el agente puede ofrecer (colores, por ejemplo). */
  suggestions: z.array(i18n).optional(),
  required: z.boolean().optional(),
});
export type TemplateField = z.infer<typeof templateField>;

const templateCategory = z.object({
  /** Clave de sistema: las categorías automáticas (ventas, compras) se buscan por clave. */
  key: z.string().regex(/^[a-z][a-z0-9_]*$/),
  name: i18n,
  defaultMinStock: z.number().nonnegative().optional(),
  /** Opciones de variante propias de la categoría, por ejemplo tallas por sistema. */
  variantOptions: z.record(z.string(), z.array(z.string())).optional(),
});
export type TemplateCategory = z.infer<typeof templateCategory>;

const exampleProduct = z.object({
  name: z.string(),
  category: z.string(),
  unit: z.string(),
  variants: z.array(z.record(z.string(), z.string())).optional(),
});

export const financeTemplateSchema = z.object({
  profile: z.enum(FINANCE_PROFILES),
  income: z.array(templateCategory).min(1),
  expense: z.array(templateCategory).min(1),
  transactionFields: z.array(templateField),
  paymentMethods: z.array(i18n).min(1),
});
export type FinanceTemplate = z.infer<typeof financeTemplateSchema>;

export const businessTemplateSchema = z.object({
  type: z.enum(BUSINESS_TYPES),
  name: i18n,
  description: i18n,
  modules: z.array(z.enum(MODULES)).min(1),
  financeProfile: z.enum(FINANCE_PROFILES).nullable(),
  inventory: z
    .object({
      units: z.array(i18n).min(1),
      productFields: z.array(templateField),
      variantAxes: z.array(templateField),
      categories: z.array(templateCategory).min(1),
      examples: z.array(exampleProduct),
    })
    .nullable(),
  /** Métodos de pago para ventas; si hay finanzas, se usan los de la plantilla de finanzas. */
  paymentMethods: z.array(i18n).min(1),
});
export type BusinessTemplate = z.infer<typeof businessTemplateSchema>;

export function pick(text: I18n, locale: Locale): string {
  return text[locale];
}
