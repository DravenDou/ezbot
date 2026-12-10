import { defineEval } from "eve/evals";

export default defineEval({
  description: "Cambio de precios en bloque: va directo a apply_price_change (sus botones son la confirmación), sin preguntar antes.",
  async test(t) {
    const turn = await t.send("sube 10% las pinturas y redondea a 0,50");
    t.calledSkill("price-changes");
    turn.calledTool("apply_price_change", { status: "pending", input: { percent: 10 } });
    // Solo antes de los botones: después del "Cancelar" de abajo sí puede preguntar qué quería.
    turn.notCalledTool("ask_question");
    turn.awaitingInput();
    // Se cancela para no cambiar los precios de la base de demostración.
    await turn.session.respondAll("deny");
  },
});
