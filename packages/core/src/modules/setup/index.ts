// API pública del módulo setup. Otros módulos importan SOLO desde aquí.
export { createSetupModule, type SetupModule, type BusinessConfig, type Category, type FieldDefinition, type Attributes, type ApplyTemplateInput, type WidgetRecord } from "./service.ts";
export * as setupTables from "./schema.ts";
export * from "./templates/index.ts";
