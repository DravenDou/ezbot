import { defineEval } from "eve/evals";

/** Un recordatorio es algo que hace el dueño (add_note); una tarea programada la hace el agente solo. */
const reminders = [
  "recuérdame pagar la luz el viernes a las 9",
  "no me dejes olvidar llamar a Ferrosur mañana a las 10",
];
const tasks = [
  { say: "cada lunes a las 8 mándame qué productos se están acabando", cron: /^0 8 \* \* 1$/ },
  { say: "todos los días a las 21 mándame cuánto vendí", cron: /^0 21 \* \* \*$/ },
  { say: "el 1 de cada mes a las 9 hazme un resumen de ingresos y gastos del mes pasado", cron: /^0 9 1 \* \*$/ },
];

export default [
  ...reminders.map((say) =>
    defineEval({
      description: `Recordatorio, no tarea programada: "${say}"`,
      async test(t) {
        await t.send(say);
        t.succeeded();
        t.calledTool("add_note");
        t.notCalledTool("schedule__tasks__create");
      },
    }),
  ),
  ...tasks.map(({ say, cron }) =>
    defineEval({
      description: `Tarea programada con cron en la zona del negocio: "${say}"`,
      async test(t) {
        const turn = await t.send(say);
        t.calledSkill("scheduled-tasks");
        turn.calledTool("schedule__tasks__create", {
          status: "pending",
          // Sin zona horaria también vale: el proveedor usa la del negocio.
          input: { expression: { type: "cron", cron, timezone: (tz: unknown) => tz === undefined || tz === "America/La_Paz" } },
        });
        t.notCalledTool("add_note");
        await turn.session.respondAll("deny");
      },
    }),
  ),
];
