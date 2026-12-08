/**
 * Simulador local de Telegram: chatea con el agente real desde el navegador, sin bot ni webhook público.
 *
 *   navegador (dev/telegram-sim.html) ──▶ este servidor ──webhook──▶ agente eve compilado ──▶ Postgres ◀── dashboard
 *              ▲                               │  ▲                          │
 *              └───────────── SSE ─────────────┘  └── Bot API falsa ─────────┘
 *
 * - Este servidor hace de Telegram en los dos sentidos: convierte lo que escribes en updates del webhook
 *   (texto, fotos, notas de voz, botones) y recibe las llamadas a la Bot API del agente
 *   (sendMessage, editMessageText...) para mostrarlas en la página.
 * - Usa el modelo y la transcripción reales de `.env`. La base por defecto es DATABASE_URL;
 *   SIM_DATABASE_URL la cambia (por ejemplo, la base de la demo para verla en el dashboard).
 * - Solo escucha en 127.0.0.1. Requiere ffmpeg (notas de voz) y la base levantada.
 *
 *   pnpm --filter @eveproy/agent sim
 */
import { execFile, spawn } from "node:child_process";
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

type Keyboard = { text: string; callback_data: string }[][] | null;
type ChatEvent =
  | { type: "bot"; id: number; text: string; keyboard: Keyboard; forceReply: boolean }
  | { type: "edit"; id: number; text?: string; keyboard: Keyboard }
  | { type: "user"; id: number; text?: string; photo?: string; voice?: { url: string; duration: number }; replyTo?: number }
  | { type: "typing" }
  | { type: "reset" };

let chatId = USER.id;
let nextMessageId = 1;
let nextUpdateId = 1;
let history: ChatEvent[] = [];
const files = new Map<string, { bytes: Buffer; type: string }>();
const clients = new Set<ServerResponse>();

function emit(event: ChatEvent) {
  const stamped = { ...event, at: Date.now() };
  if (event.type !== "typing") history.push(stamped);
  const line = `data: ${JSON.stringify(stamped)}\n\n`;
  for (const client of clients) client.write(line);
}

async function deliver(update: object) {
  const response = await fetch(`http://127.0.0.1:${AGENT_PORT}/eve/v1/telegram`, {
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

/** La Bot API falsa que usa el agente (TELEGRAM_API_BASE_URL apunta aquí). */
async function botApi(method: string, body: any, res: ServerResponse) {
  const now = Math.floor(Date.now() / 1000);
  const chat = { id: Number(body.chat_id ?? chatId), type: "private" };
  const keyboardOf = (markup: any): Keyboard => markup?.inline_keyboard ?? null;
  switch (method) {
    case "sendMessage": {
      const id = nextMessageId++;
      emit({ type: "bot", id, text: String(body.text ?? ""), keyboard: keyboardOf(body.reply_markup), forceReply: Boolean(body.reply_markup?.force_reply) });
      return json(res, 200, { ok: true, result: { message_id: id, date: now, chat, text: body.text } });
    }
    case "editMessageText": {
      const id = Number(body.message_id);
      emit({ type: "edit", id, text: String(body.text ?? ""), keyboard: keyboardOf(body.reply_markup) });
      return json(res, 200, { ok: true, result: { message_id: id, date: now, chat, text: body.text } });
    }
    case "editMessageReplyMarkup": {
      const id = Number(body.message_id);
      emit({ type: "edit", id, keyboard: keyboardOf(body.reply_markup) });
      return json(res, 200, { ok: true, result: { message_id: id, date: now, chat } });
    }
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
      try {
        body = raw.length > 0 ? JSON.parse(raw.toString()) : Object.fromEntries(url.searchParams);
      } catch {
        body = {};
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
    EVE_SCHEDULES_DISABLED: "1",
    TELEGRAM_BOT_TOKEN: TOKEN,
    TELEGRAM_BOT_USERNAME: "eveproy_sim_bot",
    TELEGRAM_WEBHOOK_SECRET_TOKEN: SECRET,
    TELEGRAM_API_BASE_URL: `http://127.0.0.1:${SIM_PORT}`,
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
