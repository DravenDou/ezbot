import { businessFinance, clothingStore, FINANCE_TEMPLATES, hardwareStore, personalFinance, SYSTEM_CATEGORY_KEYS } from "./data.ts";
import { businessTemplateSchema, financeTemplateSchema, type BusinessTemplate, type BusinessType } from "./types.ts";

export * from "./types.ts";
export { FINANCE_TEMPLATES, SYSTEM_CATEGORY_KEYS };

const ALL: BusinessTemplate[] = [hardwareStore, clothingStore, personalFinance, businessFinance];

// Valida las plantillas al cargar el módulo: un error de datos falla rápido y claro.
for (const template of ALL) businessTemplateSchema.parse(template);
for (const template of Object.values(FINANCE_TEMPLATES)) financeTemplateSchema.parse(template);

export const TEMPLATES: ReadonlyMap<BusinessType, BusinessTemplate> = new Map(ALL.map((tpl) => [tpl.type, tpl]));

export function getTemplate(type: BusinessType): BusinessTemplate {
  const template = TEMPLATES.get(type);
  if (!template) throw new Error(`Unknown business type: ${type}`);
  return template;
}

export function listTemplates(): BusinessTemplate[] {
  return [...ALL];
}
