import { defineAgent } from "eve";
import { modelOptions, selectModel } from "./lib/model.ts";

export default defineAgent({
  // Meta, Anthropic o AI Gateway según las keys disponibles (ver lib/model.ts).
  model: selectModel(),
  // Caché de 1 hora del prompt en Anthropic (ver lib/model.ts).
  ...(modelOptions() ? { modelOptions: modelOptions() } : {}),
  // Sin bash, web ni edición de archivos: el agente solo usa las herramientas del negocio.
  defaultTools: false,
  experimental: {
    workflow: {
      // Sesiones durables en Postgres (WORKFLOW_POSTGRES_URL): sobreviven reinicios y permiten réplicas.
      world: "@workflow/world-postgres",
    },
  },
});
