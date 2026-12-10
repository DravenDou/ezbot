import type { NoteView } from "@eveproy/core";
import { callBot } from "./bot.ts";
import { core } from "./core.ts";
import { t } from "./locale.ts";

/** callback_data de los botones de un aviso: "nt:d:12" (hecho) y "nt:s:12" (+1 hora). */
const PREFIX = "nt:";

function buttons(number: number) {
  return {
    inline_keyboard: [
      [
        { text: t("✅ Hecho", "✅ Done"), callback_data: `${PREFIX}d:${number}` },
        { text: t("⏰ +1 hora", "⏰ +1 hour"), callback_data: `${PREFIX}s:${number}` },
      ],
    ],
  };
}

function reminderText(note: NoteView): string {
  const lock = note.scope === "personal" ? " 🔒" : "";
  const when = note.dueTime ? ` · ${note.dueTime}` : "";
  return `⏰ ${t("Recordatorio", "Reminder")}${when}${lock}\n${note.text}`;
}

/** Manda los avisos que ya tocan. Si uno no sale, se libera para el próximo minuto. */
export async function sendDueReminders(): Promise<number> {
  const c = core();
  const config = await c.setup.getBusiness();
  if (!config?.ownerChatId) return 0;
  const due = await c.assistant.claimDueReminders();
  let sent = 0;
  for (const note of due) {
    const result = await callBot("sendMessage", { chat_id: config.ownerChatId, text: reminderText(note), reply_markup: buttons(note.number) });
    if (result.ok) sent++;
    else {
      console.error(`[reminders] could not send #${note.number}: ${result.description}`);
      await c.assistant.releaseReminder(note.number);
    }
  }
  return sent;
}

type CallbackHandle = {
  answerCallbackQuery(input: { callbackQueryId: string; text?: string }): Promise<unknown>;
  editMessageText(input: { messageId: number | string; text: string; replyMarkup?: Record<string, unknown> }): Promise<unknown>;
};

/** Botones de un aviso. Devuelve false si el callback no es de un aviso. */
export async function handleReminderButton(
  telegram: CallbackHandle,
  query: { id: string; data?: string; message?: { messageId: string; text?: string } },
): Promise<boolean> {
  const match = /^nt:([ds]):(\d+)$/.exec(query.data ?? "");
  if (!match) return false;
  const [, action, raw] = match;
  const number = Number(raw);
  const c = core();
  try {
    const note = action === "d" ? await c.assistant.updateNote({ number }, { done: true }) : await c.assistant.snoozeNote(number, 60);
    const status =
      action === "d"
        ? "nextOn" in note && note.nextOn
          ? t(`✅ Hecho. Te lo recuerdo de nuevo el ${note.nextOn}.`, `✅ Done. I'll remind you again on ${note.nextOn}.`)
          : t("✅ Hecho", "✅ Done")
        : t("⏰ Te lo recuerdo en 1 hora", "⏰ I'll remind you in 1 hour");
    await telegram.answerCallbackQuery({ callbackQueryId: query.id, text: status });
    if (query.message) {
      const original = query.message.text ?? `⏰ ${note.text}`;
      await telegram.editMessageText({ messageId: query.message.messageId, text: `${original}\n\n${status}` });
    }
  } catch (error) {
    console.error("[reminders] button failed", error);
    await telegram.answerCallbackQuery({ callbackQueryId: query.id, text: t("Ese pendiente ya no está abierto.", "That task is no longer open.") });
  }
  return true;
}
