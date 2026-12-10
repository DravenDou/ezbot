import { localClock } from "@eveproy/core";
import { defineDynamic, defineInstructions } from "eve/instructions";
import { core } from "../lib/core.ts";

/**
 * Fecha y hora local del negocio como instrucción de rol usuario: eve la agrega a la conversación solo cuando
 * cambia (a lo sumo una línea por cada media hora con mensajes) y no reescribe nada de lo anterior, así el
 * prompt de sistema queda fijo y el proveedor reutiliza la caché de toda la conversación.
 */
export default defineDynamic(async () => {
  const config = await core().setup.getBusiness();
  if (!config) return null;
  const now = localClock(new Date(), config.timezone);
  const weekday = new Intl.DateTimeFormat(config.locale === "en" ? "en-US" : "es", { weekday: "long", timeZone: "UTC" }).format(
    new Date(`${now.date}T12:00:00Z`),
  );
  // Media hora de resolución: alcanza para "en 2 horas" o "a las 10" sin agregar una línea en cada mensaje.
  const [h, m] = now.time.split(":") as [string, string];
  const time = `${h}:${Number(m) < 30 ? "00" : "30"}`;
  return defineInstructions({
    role: "user",
    content: `<clock>${weekday} ${now.date}, ~${time} (${config.timezone}). Use it for "today", "tomorrow", "in 2 hours".</clock>`,
  });
});
