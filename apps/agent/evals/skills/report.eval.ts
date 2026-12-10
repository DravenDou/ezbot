import { defineEval } from "eve/evals";
import { includes } from "eve/evals/expect";
import { noInternals } from "../checks.ts";

export default defineEval({
  description: "Reporte de la semana: carga el skill reports, abre con ### 📊 y muestra una tabla.",
  async test(t) {
    const turn = await t.send("dame el reporte de ventas de esta semana");
    t.succeeded();
    t.calledSkill("reports");
    t.calledTool("sales_report");
    t.check(turn.reply, includes("### 📊"));
    t.check(turn.reply, includes(/\|\s*:?-+/));
    t.check(turn.reply, noInternals);
  },
});
