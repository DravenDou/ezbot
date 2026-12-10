/**
 * Simulador local de Telegram: chatea con el agente real desde el navegador, sin bot ni webhook público.
 *
 *   navegador (dev/telegram-sim.html) ──▶ este servidor ──webhook──▶ agente eve compilado ──▶ Postgres ◀── dashboard
 *              ▲                               │  ▲                          │
 *              └───────────── SSE ─────────────┘  └── Bot API falsa ─────────┘
 *
 * - Este servidor hace de Telegram en los dos sentidos: convierte lo que escribes en updates del webhook
 *   (texto, fotos, notas de voz, botones, toques en widgets) y recibe las llamadas a la Bot API del agente
 *   (mensajes, borradores en vivo, mensajes enriquecidos, reacciones, widgets, fijados) para mostrarlas.
 * - El botón "Panel" abre el dashboard como Mini App con un initData firmado con el token del simulador:
 *   para que el dashboard lo acepte, levántalo con TELEGRAM_BOT_TOKEN=123456:sim ALLOWED_TELEGRAM_IDS=4242.
 * - Usa el modelo y la transcripción reales de `.env`. La base por defecto es DATABASE_URL;
 *   SIM_DATABASE_URL la cambia (por ejemplo, la base de la demo para verla en el dashboard).
 * - Solo escucha en 127.0.0.1. Requiere ffmpeg (notas de voz) y la base levantada.
 *
 *   pnpm --filter @eveproy/agent sim
 */
import { execFile, spawn } from "node:child_process";
import { createHmac } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const AGENT_DIR = fileURLToPath(new URL("..", import.meta.url));
const PAGE = join(AGENT_DIR, "dev/telegram-sim.html");
const SIM_PORT = Number(process.env.SIM_PORT ?? 3002);
const AGENT_PORT = Number(process.env.SIM_AGENT_PORT ?? 3010);
const DB_URL = process.env.SIM_DATABASE_URL ?? process.env.DATABASE_URL;
const DASHBOARD_URL = process.env.SIM_DASHBOARD_URL ?? "http://localhost:3001";
const TOKEN = "123456:sim";
const SECRET = "sim-secret";
const USER = { id: 4242, is_bot: false, first_name: "Tú", language_code: "es" };
const run = promisify(execFile);

if (!DB_URL) throw new Error("Set DATABASE_URL (apps/agent/.env) or SIM_DATABASE_URL.");

/** Nunca mostrar secretos en la consola. */
const secrets = Object.entries(process.env)
  .filter(([k, v]) => /KEY|TOKEN|SECRET|PASSWORD/.test(k) && v && v.length >= 8)
  .map(([, v]) => v!);
const redact = (s: string) => secrets.reduce((acc, value) => acc.split(value).join("[REDACTED]"), s);

// ---------- Estado del chat ----------

type Keyboard = { text: string; callback_data: string; style?: string }[][] | null;
type ChatEvent =
  | { type: "bot"; id: number; text: string; markdown?: boolean; keyboard: Keyboard; forceReply: boolean; document?: { name: string; size: number; url: string } | null }
  | { type: "edit"; id: number; text?: string; keyboard: Keyboard }
  | { type: "user"; id: number; text?: string; photo?: string; voice?: { url: string; duration: number }; replyTo?: number; reaction?: string | null }
  | { type: "draft"; draftId: number; text: string; markdown?: boolean }
  | { type: "reaction"; id: number; emoji: string | null }
  | { type: "widget"; id: number; html: string; chatData: string | null; caption?: string; keyboard: Keyboard }
  | { type: "widgetData"; id: number; chatData: string | null }
  | { type: "pin"; id: number }
  | { type: "unpin"; id: number }
  | { type: "typing" }
  | { type: "reset" };

/** Pedidos de widgets esperando answerWidgetQuery del agente. */
const pendingQueries = new Map<string, (data: string) => void>();
let nextQueryId = 1;

let chatId = USER.id;
let nextMessageId = 1;
let nextUpdateId = 1;
let history: ChatEvent[] = [];
const files = new Map<string, { bytes: Buffer; type: string }>();
const clients = new Set<ServerResponse>();

function emit(event: ChatEvent) {
  const stamped = { ...event, at: Date.now() };
  // El historial (para recargar la página) guarda el estado final: sin borradores y con widgets y reacciones al día.
  if (event.type === "widgetData") {
    const widget = history.find((e) => e.type === "widget" && e.id === event.id);
    if (widget && widget.type === "widget") widget.chatData = event.chatData;
  } else if (event.type === "reaction") {
    const user = history.find((e) => e.type === "user" && e.id === event.id);
    if (user && user.type === "user") user.reaction = event.emoji;
  } else if (event.type !== "typing" && event.type !== "draft") history.push(stamped);
  const line = `data: ${JSON.stringify(stamped)}\n\n`;
  for (const client of clients) client.write(line);
}

async function deliver(update: object) {
  // Igual que el webhook real: todo entra por la puerta del agente que atiende widgets y reenvía el resto a eve.
  const response = await fetch(`http://127.0.0.1:${AGENT_PORT}/eve/v1/tg/updates`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": SECRET },
    body: JSON.stringify({ update_id: nextUpdateId++, ...update }),
  });
  if (!response.ok) throw new Error(`agent webhook returned ${response.status}`);
}

function incoming(extra: Record<string, unknown>) {
  const message_id = nextMessageId++;
  return {
    message_id,
    message: { message_id, date: Math.floor(Date.now() / 1000), chat: { id: chatId, type: "private", first_name: USER.first_name }, from: USER, ...extra },
  };
}

// ---------- HTTP ----------

function readBody(req: IncomingMessage, limit = 15 * 1024 * 1024): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > limit) {
        reject(new Error("body too large"));
        req.destroy();
      } else chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

/** Notas de voz como las de Telegram: OGG/Opus mono. El navegador graba WebM u OGG según el motor. */
async function toOggOpus(audio: Buffer): Promise<Buffer> {
  const dir = await mkdtemp(join(tmpdir(), "sim-voice-"));
  try {
    await writeFile(join(dir, "in"), audio);
    await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-i", join(dir, "in"), "-ac", "1", "-c:a", "libopus", "-b:a", "32k", join(dir, "out.ogg")], {
      timeout: 30_000,
    });
    return await readFile(join(dir, "out.ogg"));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Texto con parse_mode HTML (el panel en texto): se muestra con el mismo render de Markdown del simulador. */
function textOf(body: any): { text: string; markdown?: boolean } {
  const text = String(body.text ?? "");
  if (body.parse_mode !== "HTML") return { text };
  const markdown = text
    .replace(/<b>(.*?)<\/b>/g, "**$1**")
    .replace(/<code>(.*?)<\/code>/g, "`$1`")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .split("\n")
    .join("\n\n");
  return { text: markdown, markdown: true };
}

/** La Bot API falsa que usa el agente (TELEGRAM_API_BASE_URL apunta aquí). */
async function botApi(method: string, body: any, res: ServerResponse) {
  const now = Math.floor(Date.now() / 1000);
  const chat = { id: Number(body.chat_id ?? chatId), type: "private" };
  const keyboardOf = (markup: any): Keyboard => markup?.inline_keyboard ?? null;
  switch (method) {
    case "sendMessage": {
      const id = nextMessageId++;
      emit({ type: "bot", id, ...textOf(body), keyboard: keyboardOf(body.reply_markup), forceReply: Boolean(body.reply_markup?.force_reply) });
      return json(res, 200, { ok: true, result: { message_id: id, date: now, chat, text: body.text } });
    }
    case "editMessageText": {
      const id = Number(body.message_id);
      emit({ type: "edit", id, ...textOf(body), keyboard: keyboardOf(body.reply_markup) });
      return json(res, 200, { ok: true, result: { message_id: id, date: now, chat, text: body.text } });
    }
    case "editMessageReplyMarkup": {
      const id = Number(body.message_id);
      emit({ type: "edit", id, keyboard: keyboardOf(body.reply_markup) });
      return json(res, 200, { ok: true, result: { message_id: id, date: now, chat } });
    }
    case "sendRichMessage": {
      const id = nextMessageId++;
      const markdown = String(body.rich_message?.markdown ?? body.rich_message?.html ?? "");
      emit({ type: "bot", id, text: markdown, markdown: true, keyboard: keyboardOf(body.reply_markup), forceReply: false });
      return json(res, 200, { ok: true, result: { message_id: id, date: now, chat } });
    }
    case "sendPhoto":
    case "sendDocument": {
      const id = nextMessageId++;
      // Reenvío por file_id (documentos guardados): se muestra el archivo que el usuario subió antes.
      const ref = String(body.photo ?? body.document ?? "");
      const stored = typeof (body.photo ?? body.document) === "string" ? files.get(ref) : undefined;
      if (typeof (body.photo ?? body.document) === "string" && !stored) {
        return json(res, 400, { ok: false, error_code: 400, description: "Bad Request: wrong file identifier" });
      }
      const document = stored
        ? { name: ref.split("/").pop() ?? ref, size: stored.bytes.length, url: `/files/${ref}` }
        : typeof body.document === "object"
          ? body.document
          : null;
      emit({ type: "bot", id, text: String(body.caption ?? ""), document, keyboard: keyboardOf(body.reply_markup), forceReply: false });
      return json(res, 200, {
        ok: true,
        result: { message_id: id, date: now, chat, document: document ? { file_name: document.name, file_size: document.size } : undefined },
      });
    }
    case "sendMessageDraft":
    case "sendRichMessageDraft": {
      const markdown = method === "sendRichMessageDraft";
      const text = markdown ? String(body.rich_message?.markdown ?? "") : String(body.text ?? "");
      emit({ type: "draft", draftId: Number(body.draft_id), text: text.trim(), markdown });
      return json(res, 200, { ok: true, result: true });
    }
    case "setMessageReaction": {
      const emoji = (body.reaction as { emoji?: string }[] | undefined)?.[0]?.emoji ?? null;
      emit({ type: "reaction", id: Number(body.message_id), emoji });
      return json(res, 200, { ok: true, result: true });
    }
    case "sendWidget": {
      // SIM_WIDGETS=off imita a Telegram cuando no deja enviar widgets: el bot debe seguir en texto.
      if (process.env.SIM_WIDGETS === "off") return json(res, 400, { ok: false, error_code: 400, description: "Bad Request: INPUT_MEDIA_WIDGET_NOT_ALLOWED" });
      const id = nextMessageId++;
      const html = String(body.html ?? "");
      if (Buffer.byteLength(html) > 32768) return json(res, 400, { ok: false, error_code: 400, description: "Bad Request: INPUT_MEDIA_WIDGET_TOO_LARGE" });
      emit({ type: "widget", id, html, chatData: body.chat_data ?? null, caption: body.caption, keyboard: keyboardOf(body.reply_markup) });
      return json(res, 200, { ok: true, result: { message_id: id, date: now, chat } });
    }
    case "editMessageWidgetData": {
      const id = Number(body.message_id);
      if (!history.some((e) => e.type === "widget" && e.id === id)) return json(res, 400, { ok: false, error_code: 400, description: "Bad Request: message to edit not found" });
      emit({ type: "widgetData", id, chatData: body.chat_data ?? null });
      return json(res, 200, { ok: true, result: true });
    }
    case "answerWidgetQuery": {
      pendingQueries.get(String(body.widget_query_id))?.(String(body.data ?? ""));
      pendingQueries.delete(String(body.widget_query_id));
      return json(res, 200, { ok: true, result: true });
    }
    case "pinChatMessage":
      emit({ type: "pin", id: Number(body.message_id) });
      return json(res, 200, { ok: true, result: true });
    case "unpinChatMessage":
      emit({ type: "unpin", id: Number(body.message_id) });
      return json(res, 200, { ok: true, result: true });
    case "sendChatAction":
      emit({ type: "typing" });
      return json(res, 200, { ok: true, result: true });
    case "getFile": {
      const path = String(body.file_id ?? "");
      if (!files.has(path)) return json(res, 400, { ok: false, error_code: 400, description: "Bad Request: invalid file_id" });
      return json(res, 200, { ok: true, result: { file_id: path, file_unique_id: path, file_size: files.get(path)!.bytes.length, file_path: path } });
    }
    case "getMe":
      return json(res, 200, { ok: true, result: { id: 123456, is_bot: true, first_name: "eveproy", username: "eveproy_sim_bot" } });
    default:
      // answerCallbackQuery, setMyCommands... no cambian lo que ves en el chat.
      return json(res, 200, { ok: true, result: true });
  }
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? "/", "http://localhost");
    const path = url.pathname;

    // Lado del agente: Bot API y descarga de archivos.
    const api = /^\/bot[^/]+\/(\w+)$/.exec(path);
    if (api) {
      const raw = await readBody(req);
      let body: any = {};
      const type = String(req.headers["content-type"] ?? "");
      if (type.startsWith("multipart/form-data")) {
        // Subida de archivos (sendDocument): los campos de texto quedan en body, el archivo se guarda para descargarlo.
        const form = await new Request("http://local", { method: "POST", headers: { "content-type": type }, body: new Uint8Array(raw) }).formData();
        for (const [key, value] of form.entries()) {
          if (typeof value === "string") body[key] = value;
          else {
            const filePath = `documents/${Date.now()}-${value.name}`;
            files.set(filePath, { bytes: Buffer.from(await value.arrayBuffer()), type: value.type || "application/octet-stream" });
            body[key] = { name: value.name, size: value.size, url: `/files/${encodeURIComponent(filePath)}` };
          }
        }
      } else {
        try {
          body = raw.length > 0 ? JSON.parse(raw.toString()) : Object.fromEntries(url.searchParams);
        } catch {
          body = {};
        }
      }
      return await botApi(api[1]!, body, res);
    }
    const download = /^\/file\/bot[^/]+\/(.+)$/.exec(path) ?? /^\/files\/(.+)$/.exec(path);
    if (download) {
      const file = files.get(decodeURIComponent(download[1]!));
      if (!file) return json(res, 404, { ok: false });
      res.writeHead(200, { "content-type": file.type, "content-length": file.bytes.length });
      return res.end(file.bytes);
    }

    // Lado del navegador.
    if (req.method === "GET" && path === "/") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
      return res.end(await readFile(PAGE));
    }
    if (req.method === "GET" && path === "/events") {
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
      res.write(`event: hello\ndata: ${JSON.stringify({ dashboardUrl: DASHBOARD_URL, history })}\n\n`);
      clients.add(res);
      const heartbeat = setInterval(() => res.write(": ping\n\n"), 20_000);
      req.on("close", () => {
        clearInterval(heartbeat);
        clients.delete(res);
      });
      return;
    }
    if (req.method === "POST" && path === "/api/text") {
      const { text, replyTo } = JSON.parse((await readBody(req)).toString()) as { text: string; replyTo?: number };
      if (!text?.trim()) return json(res, 400, { error: "empty" });
      const reply = replyTo ? history.find((e) => e.type === "bot" && e.id === replyTo) : undefined;
      const update = incoming({
        text,
        ...(reply && reply.type === "bot" ? { reply_to_message: { message_id: reply.id, date: 0, chat: { id: chatId, type: "private" }, text: reply.text } } : {}),
      });
      emit({ type: "user", id: update.message_id, text, replyTo });
      await deliver({ message: update.message });
      return json(res, 200, { ok: true });
    }
    if (req.method === "POST" && path === "/api/photo") {
      const bytes = await readBody(req);
      const caption = url.searchParams.get("caption") ?? "";
      const width = Number(url.searchParams.get("w") ?? 0);
      const height = Number(url.searchParams.get("h") ?? 0);
      const filePath = `photos/file_${nextMessageId}.jpg`;
      files.set(filePath, { bytes, type: "image/jpeg" });
      const update = incoming({
        photo: [{ file_id: filePath, file_unique_id: filePath, width, height, file_size: bytes.length }],
        ...(caption ? { caption } : {}),
      });
      emit({ type: "user", id: update.message_id, photo: `/files/${filePath}`, text: caption || undefined });
      await deliver({ message: update.message });
      return json(res, 200, { ok: true });
    }
    if (req.method === "POST" && path === "/api/voice") {
      const bytes = await toOggOpus(await readBody(req));
      const duration = Math.max(1, Math.round(Number(url.searchParams.get("duration") ?? 1)));
      const filePath = `voice/file_${nextMessageId}.oga`;
      files.set(filePath, { bytes, type: "audio/ogg" });
      const update = incoming({ voice: { file_id: filePath, file_unique_id: filePath, duration, mime_type: "audio/ogg", file_size: bytes.length } });
      emit({ type: "user", id: update.message_id, voice: { url: `/files/${filePath}`, duration } });
      await deliver({ message: update.message });
      return json(res, 200, { ok: true });
    }
    if (req.method === "POST" && path === "/api/press") {
      const { messageId, data } = JSON.parse((await readBody(req)).toString()) as { messageId: number; data: string };
      const message = history.find((e) => e.type === "bot" && e.id === messageId);
      await deliver({
        callback_query: {
          id: `cb-${Date.now()}`,
          from: USER,
          chat_instance: "sim",
          data,
          message: { message_id: messageId, date: 0, chat: { id: chatId, type: "private" }, text: message?.type === "bot" ? message.text : "" },
        },
      });
      return json(res, 200, { ok: true });
    }
    if (req.method === "POST" && path === "/api/widget-query") {
      // Un toque dentro de un widget: llega al agente como widget_query y se espera su answerWidgetQuery.
      const { messageId, data } = JSON.parse((await readBody(req)).toString()) as { messageId: number; data: string };
      if (Buffer.byteLength(data) < 1 || Buffer.byteLength(data) > 64) return json(res, 400, { error: "data must be 1-64 bytes" });
      const id = `wq-${nextQueryId++}`;
      const answer = new Promise<string>((resolve, reject) => {
        pendingQueries.set(id, resolve);
        setTimeout(() => reject(new Error("TIMEOUT")), 15_000);
      });
      await deliver({ widget_query: { id, from: USER, chat: { id: chatId, type: "private" }, message_id: messageId, chat_instance: "sim", type: "tap", data } });
      try {
        return json(res, 200, { result: (await answer) || null });
      } catch {
        pendingQueries.delete(id);
        return json(res, 504, { error: "TIMEOUT" });
      }
    }
    if (req.method === "GET" && path === "/api/mini-app") {
      // initData firmado como lo firma Telegram (HMAC con la clave derivada del token del bot).
      const params = new URLSearchParams({ user: JSON.stringify(USER), auth_date: String(Math.floor(Date.now() / 1000)), query_id: `sim-${Date.now()}` });
      const check = [...params.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join("\n");
      const key = createHmac("sha256", "WebAppData").update(TOKEN).digest();
      params.set("hash", createHmac("sha256", key).update(check).digest("hex"));
      const theme = url.searchParams.get("theme") ?? "{}";
      const hash = new URLSearchParams({ tgWebAppData: params.toString(), tgWebAppVersion: "9.0", tgWebAppPlatform: "web", tgWebAppThemeParams: theme });
      return json(res, 200, { url: `${DASHBOARD_URL}/tg#${hash.toString()}` });
    }
    if (req.method === "POST" && path === "/api/new-chat") {
      // Otro chat = otra sesión de eve: el agente empieza sin el contexto anterior (los datos del negocio siguen).
      chatId = USER.id * 1000 + Math.floor(Math.random() * 1000);
      history = [];
      emit({ type: "reset" });
      history = [];
      return json(res, 200, { ok: true });
    }
    json(res, 404, { error: "not found" });
  } catch (error) {
    console.error("[sim]", redact(String(error)));
    if (!res.headersSent) json(res, 500, { error: String(error instanceof Error ? error.message : error) });
  }
});

// ---------- Agente ----------

const agent = spawn(join(AGENT_DIR, "node_modules/.bin/eve"), ["start", "--host", "127.0.0.1", "--port", String(AGENT_PORT)], {
  cwd: AGENT_DIR,
  env: {
    ...process.env,
    DATABASE_URL: DB_URL,
    WORKFLOW_POSTGRES_WORKER_CONCURRENCY: process.env.WORKFLOW_POSTGRES_WORKER_CONCURRENCY ?? "10",
    WORKFLOW_POSTGRES_MAX_POOL_SIZE: "12",
    // Los relojes (resumen diario, avisos, tareas programadas) van apagados salvo con SIM_SCHEDULES=on.
    ...(process.env.SIM_SCHEDULES === "on" ? {} : { EVE_SCHEDULES_DISABLED: "1" }),
    TELEGRAM_BOT_TOKEN: TOKEN,
    TELEGRAM_BOT_USERNAME: "eveproy_sim_bot",
    TELEGRAM_WEBHOOK_SECRET_TOKEN: SECRET,
    TELEGRAM_API_BASE_URL: `http://127.0.0.1:${SIM_PORT}`,
    PORT: String(AGENT_PORT),
    ALLOWED_TELEGRAM_IDS: String(USER.id),
  },
  stdio: ["ignore", "pipe", "pipe"],
});
const relay = (chunk: Buffer) => {
  for (const line of redact(chunk.toString()).split("\n")) if (line.trim()) console.log(`[agent] ${line}`);
};
agent.stdout.on("data", relay);
agent.stderr.on("data", relay);
agent.on("exit", (code) => {
  console.log(`[sim] agent exited (${code}); stopping.`);
  process.exit(code ?? 1);
});

async function shutdown() {
  agent.removeAllListeners("exit");
  agent.kill("SIGTERM");
  await new Promise((resolve) => (agent.exitCode !== null ? resolve(null) : (agent.once("exit", resolve), setTimeout(resolve, 10_000))));
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

await new Promise<void>((resolve) => server.listen(SIM_PORT, "127.0.0.1", resolve));
for (let i = 0; i < 120; i++) {
  if (await fetch(`http://127.0.0.1:${AGENT_PORT}/eve/v1/health`).then((r) => r.ok, () => false)) break;
  await new Promise((r) => setTimeout(r, 250));
}
console.log(`\n  Telegram simulado: http://localhost:${SIM_PORT}\n  Dashboard:         ${DASHBOARD_URL}\n  Base:              ${new URL(DB_URL).pathname.slice(1)}\n`);
