/**
 * Llamadas directas a la Bot API para lo que eve no cubre (widgets, borradores, reacciones, mensajes
 * enriquecidos). Usa el mismo token y la misma base que el canal, así el simulador local también las recibe.
 */
const apiBase = () => (process.env.TELEGRAM_API_BASE_URL ?? "https://api.telegram.org").replace(/\/$/, "");

export type BotResult<T = unknown> = { ok: true; result: T } | { ok: false; description: string; error_code?: number };

export async function callBot<T = unknown>(method: string, body: Record<string, unknown> = {}): Promise<BotResult<T>> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) return { ok: false, description: "TELEGRAM_BOT_TOKEN is not set" };
  try {
    const response = await fetch(`${apiBase()}/bot${token}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
    const json = (await response.json().catch(() => null)) as BotResult<T> | null;
    if (!json) return { ok: false, description: `HTTP ${response.status}` };
    if (!json.ok) console.warn(`[bot] ${method} failed: ${json.description}`);
    return json;
  } catch (error) {
    const description = error instanceof Error ? error.message : String(error);
    console.warn(`[bot] ${method} failed: ${description}`);
    return { ok: false, description };
  }
}

/** Igual que callBot pero lanza si Telegram rechaza la llamada. */
export async function mustCallBot<T = unknown>(method: string, body: Record<string, unknown> = {}): Promise<T> {
  const result = await callBot<T>(method, body);
  if (!result.ok) throw new Error(`${method}: ${result.description}`);
  return result.result;
}
