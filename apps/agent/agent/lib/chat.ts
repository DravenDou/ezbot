import { core } from "./core.ts";

/** Chat de Telegram de la conversación actual (o el del dueño si la herramienta corre fuera de Telegram). */
export async function chatOf(ctx: { channel?: { metadata?: Record<string, unknown> } }): Promise<string | null> {
  const fromChannel = ctx.channel?.metadata?.chatId;
  if (typeof fromChannel === "string" && fromChannel) return fromChannel;
  return (await core().setup.getBusiness())?.ownerChatId ?? null;
}
