import { defineEvalConfig } from "eve/evals";

/**
 * Evals con el modelo real: revisan que el agente elija la herramienta y el skill correctos y que la respuesta
 * tenga la forma pedida. Se corren con `pnpm eval` (scripts/eval.ts prepara la base de demostración).
 * Sin juez LLM: todas las comprobaciones son deterministas.
 */
export default defineEvalConfig({
  maxConcurrency: 3,
  timeoutMs: 180_000,
});
