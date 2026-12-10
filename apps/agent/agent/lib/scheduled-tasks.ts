import { allowedTelegramIds } from "./access.ts";

/** Quién creó una tarea, como lo guarda eve en el payload. */
export interface TaskCreator {
  type: string;
  authenticator: string;
  issuer?: string;
  principalId: string;
  subject?: string;
}

/** Lo que eve guarda por cada tarea: el payload validado y quién la creó. */
interface StoredTask {
  envelope?: { payload?: { task?: unknown }; principal?: TaskCreator };
}

/** "telegram:<id>" de un usuario permitido (ALLOWED_TELEGRAM_IDS). */
export function isAllowedTelegramUser(principalId: string): boolean {
  return principalId.startsWith("telegram:") && allowedTelegramIds.has(principalId.slice("telegram:".length));
}

/** El creador sigue pudiendo usar el bot. `local-dev` solo existe en `eve dev` y `eve eval`. */
export function creatorStillAllowed(creator: Pick<TaskCreator, "type" | "principalId">): boolean {
  return creator.type === "local-dev" || (creator.type === "user" && isAllowedTelegramUser(creator.principalId));
}

/** "ventas-semanales--<uuid>" → "ventas-semanales". */
export function taskLabel(name: string): string {
  return name.replace(/--[0-9a-f-]{36}$/i, "");
}

/** El mensaje que abre la conversación de una tarea; el skill scheduled-tasks dice qué hacer con él. */
export function taskMessage(label: string, task: string): string {
  return `[scheduled_task] ${label}: ${task}`;
}

/** La tarea y su creador desde el payload guardado, o null si no tiene la forma esperada. */
export function readStoredTask(payload: unknown): { task: string; creator: TaskCreator } | null {
  const envelope = (payload as StoredTask | null)?.envelope;
  const task = envelope?.payload?.task;
  const creator = envelope?.principal;
  if (typeof task !== "string" || !creator?.principalId || !creator.type || !creator.authenticator) return null;
  return { task, creator };
}

/** La identidad con la que corre la tarea: la de quien la creó, como si escribiera desde Telegram. */
export function creatorAuth(creator: TaskCreator): {
  principalType: string;
  authenticator: string;
  principalId: string;
  issuer?: string;
  subject?: string;
  attributes: Record<string, string>;
} {
  return {
    principalType: creator.type,
    authenticator: creator.authenticator,
    principalId: creator.principalId,
    ...(creator.issuer ? { issuer: creator.issuer } : {}),
    ...(creator.subject ? { subject: creator.subject } : {}),
    attributes: creator.principalId.startsWith("telegram:") ? { user_id: creator.principalId.slice("telegram:".length) } : {},
  };
}
