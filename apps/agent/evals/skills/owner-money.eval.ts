import { defineEval } from "eve/evals";
import { includes } from "eve/evals/expect";
import { noInternals } from "../checks.ts";

export default defineEval({
  description: "La plata del dueño: carga el skill, usa owner_money y responde con la forma 🧍.",
  async test(t) {
    const turn = await t.send("¿cuánto puedo sacar este mes para mí?");
    t.succeeded();
    t.calledSkill("owner-money");
    t.calledTool("owner_money");
    t.notCalledTool("record_transaction");
    t.check(turn.reply, includes("🧍"));
    t.check(turn.reply, noInternals);
  },
});
