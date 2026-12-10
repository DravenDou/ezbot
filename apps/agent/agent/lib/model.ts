import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { EveLanguageModel } from "eve";
import { mockModel } from "eve/evals";
import { anthropic } from "eve/models/anthropic";

/**
 * Tres proveedores soportados. LLM_PROVIDER elige el preferido; si falta su key,
 * se usa el siguiente que tenga key (orden: preferido, meta, anthropic, gateway).
 */
export type Provider = "meta" | "anthropic" | "gateway";

const DEFAULT_MODELS: Record<Provider, string> = {
  meta: "muse-ember-1.1",
  anthropic: "claude-sonnet-5-5",
  gateway: "anthropic/claude-sonnet-5.5",
};

const KEYS: Record<Provider, string> = {
  meta: "MODEL_API_KEY",
  anthropic: "ANTHROPIC_API_KEY",
  gateway: "AI_GATEWAY_API_KEY",
};

function hasKey(provider: Provider): boolean {
  return Boolean(process.env[KEYS[provider]]);
}

export function resolveProvider(): Provider | "mock" {
  if (process.env.LLM_PROVIDER === "mock") return "mock";
  const preferred = (process.env.LLM_PROVIDER ?? "meta") as Provider;
  const order: Provider[] = [preferred, ...(["meta", "anthropic", "gateway"] as const).filter((p) => p !== preferred)];
  const available = order.find(hasKey);
  if (!available) {
    // Sin ninguna key (por ejemplo durante `eve build`): se devuelve el preferido y la llamada fallará con un error claro.
    console.warn(`[model] No API key found for ${order.join(", ")}. Set ${KEYS[preferred]}.`);
    return preferred;
  }
  if (available !== preferred) console.warn(`[model] ${KEYS[preferred]} is missing; falling back to ${available}.`);
  return available;
}

function modelIdFor(provider: Provider): string {
  // LLM_MODEL solo aplica al proveedor preferido; el respaldo usa su propio default o <PROVIDER>_MODEL.
  const specific = process.env[`${provider.toUpperCase()}_MODEL`];
  if (specific) return specific;
  if ((process.env.LLM_PROVIDER ?? "meta") === provider && process.env.LLM_MODEL) return process.env.LLM_MODEL;
  return DEFAULT_MODELS[provider];
}

/**
 * Caché del prompt en Anthropic. Por defecto 1 hora: el dueño escribe a ratos, con pausas de más de 5 minutos,
 * y con la caché normal casi cada mensaje volvería a pagar toda la conversación. PROMPT_CACHE_TTL=5m la deja en 5 minutos.
 * Solo aplica a Anthropic: en otros proveedores eve trataría al modelo como si fuera de Anthropic.
 */
export function modelOptions(): { promptCache: { anthropic: { ttl?: "1h" } } } | undefined {
  const provider = resolveProvider();
  if (provider !== "anthropic" && !(provider === "gateway" && modelIdFor("gateway").startsWith("anthropic/"))) return undefined;
  return { promptCache: { anthropic: process.env.PROMPT_CACHE_TTL === "5m" ? {} : { ttl: "1h" } } };
}

/** Un id string se enruta por AI Gateway; una instancia llama al proveedor directo. */
export function selectModel(): EveLanguageModel | string {
  const provider = resolveProvider();
  if (provider === "mock") {
    console.warn("[model] LLM_PROVIDER=mock: scripted model for end-to-end tests, not for production.");
    return scriptedModel();
  }
  const modelId = modelIdFor(provider);
  console.info(`[model] using ${provider}:${modelId}`);
  switch (provider) {
    case "meta": {
      const meta = createOpenAICompatible({
        name: "meta",
        baseURL: process.env.META_BASE_URL ?? "https://api.meta.ai/v1",
        apiKey: process.env.MODEL_API_KEY,
      });
      return meta.chatModel(modelId);
    }
    case "anthropic":
      return anthropic(modelId);
    case "gateway":
      return modelId;
  }
}

/**
 * Modelo guionado para pruebas de punta a punta sin proveedor: un mensaje
 * "mock: <tool> <json>" hace que llame esa herramienta; luego responde con su resultado.
 */
function scriptedModel() {
  return mockModel({
    modelId: "scripted",
    provider: "eveproy-test",
    respond: ({ messages, lastUserMessage, toolResults, tools }) => {
      // Las notas que agrega el sistema (<clock>, <owner_memory>) no son mensajes del usuario.
      const injected = (m: (typeof messages)[number]) => m.role === "user" && /^\s*<(clock|owner_memory)>/.test(m.text);
      const last = [...messages].reverse().find((m) => !injected(m));
      if (last?.role === "tool") return `RESULT ${JSON.stringify(toolResults.at(-1)?.output)}`;
      // eve agrega "Attached file …" al texto de un mensaje con foto.
      const said = (lastUserMessage ?? "").replace(/Attached file .*$/s, "").trim();
      const match = /^mock:\s*(\w+)\s*(\{.*\})?\s*$/s.exec(said);
      if (!match) return `ECHO ${said}`;
      const name = match[1]!;
      if (!tools.some((tool) => tool.name === name)) return `NO_TOOL ${name}`;
      return { toolCalls: [{ name, input: JSON.parse(match[2] ?? "{}") }] };
    },
  });
}

