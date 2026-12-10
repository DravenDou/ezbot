import { core } from "./core.ts";

/**
 * Copia un mensaje al historial buscable (history.messages). Se guarda en segundo plano y desde el canal,
 * no con un hook de eve: un hook es un paso más del turno y lo demora. Es una copia para buscar:
 * si falla, la conversación sigue igual.
 */
function keep(chatId: string, ref: string, role: "owner" | "bot", text: string | undefined): void {
  if (!text?.trim()) return;
  core()
    .history.recordMessage({ chatId, ref, role, text })
    .catch((error: unknown) => console.warn("[history] could not store a message", error));
}

/** Lo que escribió (o dijo, en una nota de voz) el dueño. */
export function keepOwnerMessage(chatId: string, messageId: string, text: string | undefined): void {
  keep(chatId, `m:${messageId}`, "owner", text);
}

/** La respuesta del bot en un turno (una por parte de respuesta). */
export function keepReply(chatId: string, turnId: string | undefined, partId: string, text: string): void {
  keep(chatId, `r:${turnId ?? "-"}:${partId}`, "bot", text);
}
