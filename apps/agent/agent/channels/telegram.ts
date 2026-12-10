import { defaultTelegramAuth, telegramChannel, type TelegramContext, type TelegramMessage } from "eve/channels/telegram";
import { allowedTelegramIds } from "../lib/access.ts";
import { runCommand } from "../lib/commands.ts";
import { core } from "../lib/core.ts";
import { keepOwnerMessage } from "../lib/history.ts";
import { acknowledge, liveChatEvents, liveChatFetch } from "../lib/live-chat.ts";
import { refreshLocale } from "../lib/locale.ts";
import { handleReminderButton } from "../lib/reminders.ts";
import { transcribeVoiceNote } from "../lib/transcribe.ts";

/** Permite apuntar a un Bot API server propio o a un Telegram falso en pruebas. */
const apiBaseUrl = process.env.TELEGRAM_API_BASE_URL?.replace(/\/$/, "");

const allowed = allowedTelegramIds;

export default telegramChannel({
  botUsername: process.env.TELEGRAM_BOT_USERNAME,
  // Todas las llamadas del canal pasan por liveChatFetch (botones con color, textos traducidos).
  api: { ...(apiBaseUrl ? { apiBaseUrl } : {}), fetch: liveChatFetch },
  // Borradores en vivo, respuesta enriquecida y reacciones (ver lib/live-chat.ts).
  events: liveChatEvents,
  // Fotos (facturas, listas) y documentos; el audio de voz lo maneja onMessage.
  uploadPolicy: { allowedMediaTypes: ["image/*", "application/pdf"], maxBytes: 10 * 1024 * 1024 },
  async onMessage(ctx, message) {
    const userId = message.from?.id ?? "";
    // Un solo negocio: solo chats privados de usuarios permitidos.
    if (message.chat.type !== "private") return null;
    if (!allowed.has(userId)) {
      await ctx.telegram.sendMessage(
        `Este bot es privado. Tu ID de Telegram es ${userId || "desconocido"}: pídele al dueño que lo agregue a ALLOWED_TELEGRAM_IDS.\n` +
          `This bot is private. Your Telegram ID is ${userId || "unknown"}.`,
      );
      return null;
    }

    await rememberOwnerChat(message.chat.id);
    if (await runCommand(message.text, message.chat.id)) return null;
    acknowledge(ctx.telegram, message.chat.id, Number(message.messageId));

    const context: string[] = [];
    const filed = await keepFiles(message);
    if (filed) context.push(filed);
    const voice = voiceFileOf(message);
    if (voice) {
      const transcript = await transcribeIncomingVoice(ctx, voice.fileId);
      // eve 1.10 no convierte las notas de voz de Telegram en adjuntos (solo fotos y documentos):
      // transcribimos aquí y el texto llega al agente como si el usuario lo hubiera escrito.
      setMessageText(message, transcript ?? "");
      context.push(
        transcript
          ? `<voice_note>The user's message was a voice note (${voice.duration ?? "?"}s), transcribed automatically. Treat the text as what they said.</voice_note>`
          : `<voice_note>The user sent a voice note but it could not be transcribed. Ask them, in their language, to repeat it or type it.</voice_note>`,
      );
    }

    // Copia buscable con search_history (texto, pie de foto o la transcripción de la nota de voz).
    keepOwnerMessage(message.chat.id, message.messageId, message.text || message.caption);

    return { auth: defaultTelegramAuth(message), context };
  },
  // Botones de los avisos de pendientes (✅ Hecho / ⏰ +1 hora). Las aprobaciones las maneja eve.
  async onCallbackQuery(ctx, query) {
    if (!allowed.has(query.from.id)) return;
    await refreshLocale();
    await handleReminderButton(ctx.telegram, query);
  },
});

/**
 * Cada foto o PDF que llega queda guardado como documento (el archivo sigue en Telegram: se guarda su file_id).
 * El agente decide si archivarlo con título según lo que el usuario pidió.
 */
async function keepFiles(message: TelegramMessage): Promise<string | null> {
  const files = message.attachments.filter((a) => a.kind === "photo" || a.kind === "document");
  // Telegram manda cada foto en varios tamaños: se guarda la más grande.
  const photo = files.filter((a) => a.kind === "photo").sort((a, b) => (b.size ?? 0) - (a.size ?? 0))[0];
  const keep = [...(photo ? [photo] : []), ...files.filter((a) => a.kind === "document")];
  const numbers: number[] = [];
  for (const file of keep) {
    if (!file.fileUniqueId) continue;
    try {
      const doc = await core().assistant.receiveFile({
        chatId: message.chat.id,
        fileId: file.fileId,
        fileUniqueId: file.fileUniqueId,
        media: file.kind,
        mimeType: file.mediaType ?? null,
        fileName: file.fileName ?? null,
        size: file.size ?? null,
        caption: message.text || null,
      });
      numbers.push(doc.number);
    } catch (error) {
      console.error("[telegram] could not keep file", error);
    }
  }
  if (numbers.length === 0) return null;
  const list = numbers.map((n) => `#${n}`).join(", ");
  return `<files>The attached file is stored as document ${list} (not filed yet). If it is an invoice, receipt, warranty, contract, ID or anything worth keeping, file it with save_document after doing what the user asked.</files>`;
}

function voiceFileOf(message: TelegramMessage): { fileId: string; duration?: number } | null {
  const raw = message.raw as { voice?: { file_id?: string; duration?: number }; audio?: { file_id?: string; duration?: number } };
  const media = raw.voice ?? raw.audio;
  return media?.file_id ? { fileId: media.file_id, duration: media.duration } : null;
}

async function transcribeIncomingVoice(ctx: TelegramContext, fileId: string): Promise<string | null> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) return null;
  try {
    await ctx.telegram.startTyping("typing");
    const file = await ctx.telegram.request("getFile", { file_id: fileId });
    const path = (file.body as { result?: { file_path?: string } } | undefined)?.result?.file_path;
    if (!path) throw new Error("getFile returned no file_path");
    const response = await fetch(`${apiBaseUrl ?? "https://api.telegram.org"}/file/bot${token}/${path}`, { signal: AbortSignal.timeout(20_000) });
    if (!response.ok) throw new Error(`download failed: HTTP ${response.status}`);
    const audio = new Uint8Array(await response.arrayBuffer());
    const { text, provider } = await transcribeVoiceNote(audio);
    console.info(`[voice] transcribed ${audio.byteLength} bytes with ${provider}`);
    return text;
  } catch (error) {
    console.error("[voice] transcription failed", error);
    return null;
  }
}

function setMessageText(message: TelegramMessage, text: string) {
  (message as unknown as { text: string }).text = text;
}

/** Guarda el chat del dueño para alertas y el resumen diario (una vez configurado el negocio). */
async function rememberOwnerChat(chatId: string) {
  try {
    const config = await core().setup.getBusiness();
    if (config && config.ownerChatId !== chatId) await core().setup.updateSettings({ ownerChatId: chatId });
  } catch (error) {
    console.error("[telegram] could not store owner chat", error);
  }
}
