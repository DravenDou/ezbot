import { defineEval } from "eve/evals";
import { includes } from "eve/evals/expect";
import { noInternals } from "../checks.ts";

/** El historial tiene conversaciones de hace semanas (scripts/eval.ts); la conversación nueva no las ve. */
export default [
  { ask: "¿a cuánto me dijo Ferrosur que sube el cemento?", expect: /52/ },
  { ask: "¿cuál era el número del técnico de la cámara frigorífica?", expect: /71234567/ },
].map(({ ask, expect }) =>
  defineEval({
    description: `Busca en el historial: "${ask}"`,
    async test(t) {
      const turn = await t.send(ask);
      t.succeeded();
      t.calledSkill("history");
      t.calledTool("search_history");
      t.check(turn.reply, includes(expect));
      t.check(turn.reply, includes("🔎"));
      t.check(turn.reply, noInternals);
    },
  }),
);
