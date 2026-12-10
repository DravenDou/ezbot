import { defineEval } from "eve/evals";
import { includes } from "eve/evals/expect";

const data = {
  date: "2026-12-10",
  runningOut: [{ product: "Silicona transparente", left: 1, unit: "unidad", daysLeft: 1, suggestedOrder: 10 }],
  costChanges: [{ product: "Cemento 50 kg", oldCost: 45, newCost: 48, price: 58, suggestedPrice: 62 }],
  fixedExpensesNext3Days: [{ description: "Alquiler del local", amount: 2500, on: "2026-12-12" }],
  tasks: [{ text: "Llamar a Ferrosur", time: "10:00" }],
};

export default defineEval({
  description: "Mensaje del sistema [morning_briefing]: carga el skill briefings, no llama herramientas y da consejos concretos.",
  async test(t) {
    const turn = await t.send(`[morning_briefing] ${JSON.stringify(data)}`);
    t.succeeded();
    t.calledSkill("briefings");
    t.usedNoTools();
    t.check(turn.reply, includes("> 💡"));
    t.check(turn.reply, includes(/Silicona/));
    t.check(turn.reply, includes(/Alquiler/));
  },
});
