import { formatMoney } from "@eveproy/core";
import { defineDynamic, defineInstructions } from "eve/instructions";
import { syncCommandMenu } from "../lib/commands.ts";
import { core } from "../lib/core.ts";
import { ONBOARDING } from "../lib/onboarding.ts";
import { refreshLocale } from "../lib/locale.ts";

/**
 * Estado actual del negocio, inyectado como instrucción de sistema antes de cada llamada
 * al modelo. Así el agente "ve" su propia configuración y los cambios aparecen al instante.
 */
export default defineDynamic(async () => {
  await refreshLocale();
  const snapshot = await core().setup.getSnapshot();
  if (!snapshot) {
    return defineInstructions({
      content: `<business>\nstatus: NOT CONFIGURED. Run the onboarding below.\n</business>\n\n${ONBOARDING}`,
    });
  }
  const { business, categories, fields } = snapshot;
  // El menú "/" de Telegram sigue el idioma del negocio.
  syncCommandMenu(business.locale);
  const byModule = (m: string) => categories.filter((c) => c.module === m);

  const lines = [
    "<business>",
    "status: configured",
    `name: ${business.name ?? "(not set)"}`,
    `type: ${business.type}`,
    `language: ${business.locale}`,
    `modules: ${business.modules.join(", ")}`,
    `currency: ${business.currency} (write money like this: ${formatMoney(business, 1234.5)})`,
    // La fecha y la hora van en <clock> (instructions/clock.ts): si estuvieran aquí, cada hora cambiaría el
    // prompt de sistema y el modelo tendría que volver a leer toda la conversación sin caché.
    `timezone: ${business.timezone}`,
    `daily summary hour: ${business.dailySummaryHour}:00`,
    `morning briefing hour: ${business.briefingHour}:00`,
    `payment methods: ${business.paymentMethods.join(", ") || "-"}`,
  ];
  if (business.modules.includes("inventory")) {
    lines.push(`units: ${business.units.join(", ")}`);
    lines.push("inventory categories (name | default min stock | variant options):");
    for (const c of byModule("inventory")) {
      const opts = c.variantOptions ? Object.entries(c.variantOptions).map(([k, v]) => `${k}=${v.join("/")}`).join("; ") : "";
      lines.push(`  • ${c.name} | ${c.defaultMinStock ?? 0}${opts ? ` | ${opts}` : ""}`);
    }
    lines.push(`product fields: ${describeFields(fields.filter((f) => f.entity === "product"))}`);
    lines.push(`variant axes: ${describeFields(fields.filter((f) => f.entity === "variant"))}`);
  }
  if (business.modules.includes("finance")) {
    lines.push(`income categories: ${byModule("income").map((c) => c.name).join(", ")}`);
    lines.push(`expense categories: ${byModule("expense").map((c) => c.name).join(", ")}`);
    lines.push(`transaction fields: ${describeFields(fields.filter((f) => f.entity === "transaction"))}`);
  }
  lines.push("</business>");
  return defineInstructions({ content: lines.join("\n") });
});

function describeFields(list: { key: string; label: string; type: string; options: string[]; suggestions: string[] }[]): string {
  if (list.length === 0) return "-";
  return list
    .map((f) => {
      const extra = f.options.length > 0 ? ` [${f.options.join("/")}]` : f.suggestions.length > 0 ? ` (e.g. ${f.suggestions.slice(0, 5).join(", ")})` : "";
      return `${f.label} {key: ${f.key}, ${f.type}}${extra}`;
    })
    .join("; ");
}
