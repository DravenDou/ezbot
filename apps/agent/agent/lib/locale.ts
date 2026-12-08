import { core } from "./core.ts";

export type Locale = "es" | "en";

let cached: Locale = (process.env.DEFAULT_LOCALE as Locale) ?? "es";

/** Idioma del negocio para textos fuera del modelo (prompts de aprobación). Se refresca en cada llamada al modelo. */
export function locale(): Locale {
  return cached;
}

export async function refreshLocale(): Promise<Locale> {
  const config = await core().setup.getBusiness();
  if (config) cached = config.locale;
  return cached;
}

export function t(es: string, en: string): string {
  return cached === "es" ? es : en;
}
