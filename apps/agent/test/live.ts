/**
 * Conversación real con el modelo configurado: el mismo agente compilado que va a producción,
 * pero con un Telegram falso. Sirve para evaluar si el modelo (Muse Ember, Claude...) usa bien
 * las herramientas: onboarding, carga de productos, venta, foto de factura, nota de voz,
 * personalización y corrección.
 *
 * - Usa las keys de `.env` (MODEL_API_KEY, etc.) y la transcripción real de Meta.
 * - Telegram es falso: el bot no envía nada a nadie. La base es `eveproy_live` (se recrea).
 * - Aprueba todo lo que pide aprobación y contesta las preguntas con respuestas guionadas.
 * - Requiere: `pnpm db:up` y ffmpeg en el PATH.
 *
 *   pnpm --filter @eveproy/agent test:live
 */
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createCore } from "@eveproy/core";
import { runMigrations } from "@eveproy/core/migrate";
import pg from "pg";

const AGENT_DIR = fileURLToPath(new URL("..", import.meta.url));
const FIXTURES = join(AGENT_DIR, "test/fixtures");
const ADMIN_URL = process.env.LIVE_ADMIN_URL ?? "postgres://eveproy:eveproy@localhost:5433/eveproy";
const DB_URL = ADMIN_URL.replace(/\/[^/]+$/, "/eveproy_live");
const WORKFLOW_URL = process.env.WORKFLOW_POSTGRES_URL ?? ADMIN_URL.replace(/\/[^/]+$/, "/workflow");
const FAKE_PORT = Number(process.env.LIVE_FAKE_PORT ?? 39190);
const AGENT_PORT = Number(process.env.LIVE_AGENT_PORT ?? 39182);
const SECRET = "live-secret";
// Un chat nuevo en cada corrida: eve continúa la sesión por chat, así no arrastra contexto viejo.
const OWNER = 700_000_000 + (Date.now() % 100_000_000);
const QUIET_MS = Number(process.env.LIVE_QUIET_MS ?? 9000);
const TURN_TIMEOUT_MS = 180_000;

const work = mkdtempSync(join(tmpdir(), "eveproy-live-"));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Nunca imprimir secretos: se reemplazan en cualquier log que se muestre. */
const secrets = Object.entries(process.env)
  .filter(([k, v]) => /KEY|TOKEN|SECRET|PASSWORD/.test(k) && v && v.length >= 8)
  .map(([, v]) => v!);
const redact = (s: string) => secrets.reduce((acc, value) => acc.split(value).join("[REDACTED]"), s);

// ---------- Telegram falso ----------

type Call = { method: string; body: any; at: number; messageId?: number };
const calls: Call[] = [];
let messageId = 5000;
const FILES: Record<string, { path: string; file: string; type: string }> = {
  "photo-1": { path: "photos/invoice.jpg", file: "invoice.jpg", type: "image/jpeg" },
  "voice-1": { path: "voice/question.oga", file: "question.ogg", type: "audio/ogg" },
};

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks)));
  });
}

const fake = createServer(async (req, res) => {
  const url = req.url ?? "";
  const raw = await readBody(req);
  if (url.startsWith("/file/bot")) {
    const entry = Object.values(FILES).find((f) => url.endsWith(f.path));
    if (!entry) return res.writeHead(404).end();
    res.writeHead(200, { "content-type": entry.type });
    return res.end(readFileSync(join(FIXTURES, entry.file)));
  }
  let method = /^\/bot[^/]+\/(\w+)/.exec(url)?.[1] ?? url;
  let body: any = {};
  try {
    body = raw.length > 0 ? JSON.parse(raw.toString()) : {};
  } catch {
    body = {};
  }
  // Mensajes enriquecidos (sendRichMessage) cuentan como respuesta de texto: se registran como sendMessage.
  if (method === "sendRichMessage") {
    method = "sendMessage";
    body = { ...body, text: String(body.rich_message?.markdown ?? "").replace(/\\([$])/g, "$1") };
  }
  const call: Call = { method, body, at: Date.now() };
  let result: unknown = true;
  if (method === "getFile") result = { file_id: body.file_id, file_path: FILES[body.file_id]?.path ?? "missing" };
  if (method === "sendMessage") {
    call.messageId = ++messageId;
    result = { message_id: call.messageId, date: Math.floor(Date.now() / 1000), chat: { id: Number(body.chat_id), type: "private" }, text: body.text };
  }
  if (method === "editMessageText") {
    call.messageId = Number(body.message_id);
    result = { message_id: call.messageId, date: Math.floor(Date.now() / 1000), chat: { id: Number(body.chat_id), type: "private" }, text: body.text };
  }
  calls.push(call);
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify({ ok: true, result }));
});

// ---------- Driver ----------

let updateId = 1;
async function post(update: object) {
  const response = await fetch(`http://127.0.0.1:${AGENT_PORT}/eve/v1/tg/updates`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": SECRET },
    body: JSON.stringify({ update_id: updateId++, ...update }),
  });
  if (!response.ok) throw new Error(`webhook returned ${response.status}`);
}
function message(extra: object) {
  return {
    message: {
      message_id: ++messageId,
      date: Math.floor(Date.now() / 1000),
      chat: { id: OWNER, type: "private" },
      from: { id: OWNER, is_bot: false, first_name: "Pepe", language_code: "es" },
      ...extra,
    },
  };
}

type Button = { text: string; callback_data: string };
type Policy = {
  /** Elige un botón de una pregunta con opciones (por defecto, el primero). */
  choose?: (prompt: string, options: string[]) => number;
  /** Respuesta a una pregunta libre (ForceReply). */
  reply?: (prompt: string) => string;
};

type Turn = { bot: string[]; approvals: string[]; questions: string[] };

/**
 * Envía la entrada del usuario y atiende el turno hasta que el bot se queda en silencio:
 * aprueba, elige opciones y responde preguntas libres según la política.
 */
async function turn(label: string, update: object, policy: Policy = {}): Promise<Turn> {
  console.log(`\n👤 ${label}`);
  const since = Date.now();
  const handled = new Set<Call>();
  const out: Turn = { bot: [], approvals: [], questions: [] };
  await post(update);
  const end = since + TURN_TIMEOUT_MS;
  while (Date.now() < end) {
    await sleep(300);
    const recent = calls.filter((c) => c.at >= since);
    for (const c of recent) {
      if (handled.has(c) || c.method !== "sendMessage") continue;
      const markup = c.body.reply_markup;
      if (markup?.inline_keyboard) {
        handled.add(c);
        const buttons = (markup.inline_keyboard as Button[][]).flat();
        const approve = buttons.find((b) => /^(✅ )?(approve|aprobar)$/i.test(b.text));
        let pressed: Button;
        if (approve) {
          out.approvals.push(c.body.text);
          console.log(`🔐 ${c.body.text}  → [${approve.text}]`);
          pressed = approve;
        } else {
          const index = Math.max(0, Math.min(buttons.length - 1, policy.choose?.(c.body.text, buttons.map((b) => b.text)) ?? 0));
          pressed = buttons[index]!;
          out.questions.push(c.body.text);
          console.log(`❓ ${c.body.text}  [${buttons.map((b) => b.text).join(" | ")}] → [${pressed.text}]`);
        }
        await post({
          callback_query: {
            id: `cb-${Date.now()}`,
            from: { id: OWNER, is_bot: false, first_name: "Pepe" },
            chat_instance: "live",
            data: pressed.callback_data,
            message: { message_id: c.messageId, date: 0, chat: { id: OWNER, type: "private" }, text: c.body.text },
          },
        });
      } else if (markup?.force_reply) {
        handled.add(c);
        const answer = policy.reply?.(c.body.text) ?? "Sí";
        out.questions.push(c.body.text);
        console.log(`❓ ${c.body.text}\n👤 ↳ ${answer}`);
        await post(message({ text: answer, reply_to_message: { message_id: c.messageId, date: 0, chat: { id: OWNER, type: "private" }, text: c.body.text } }));
      }
    }
    const pending = recent.some((c) => c.method === "sendMessage" && (c.body.reply_markup?.inline_keyboard || c.body.reply_markup?.force_reply) && !handled.has(c));
    const last = recent.at(-1);
    const replied = recent.some((c) => c.method === "sendMessage" && !c.body.reply_markup);
    if (!pending && replied && last && Date.now() - last.at > QUIET_MS) break;
  }
  // Texto final de cada mensaje del bot (los editados quedan con su última versión).
  const texts = new Map<number, string>();
  for (const c of calls) {
    if (c.at < since || !c.messageId || typeof c.body.text !== "string") continue;
    if (c.method === "sendMessage" && c.body.reply_markup) continue;
    if (c.method === "sendMessage" || c.method === "editMessageText") texts.set(c.messageId, c.body.text);
  }
  out.bot = [...texts.values()];
  for (const text of out.bot) console.log(`🤖 ${text.replace(/\n/g, "\n   ")}`);
  const lastAt = calls.filter((c) => c.at >= since).at(-1)?.at ?? Date.now();
  console.log(`   (${((lastAt - since) / 1000).toFixed(1)} s hasta el último mensaje del bot)`);
  return out;
}

const say = (text: string, policy?: Policy) => turn(text, message({ text }), policy);

const results: { name: string; ok: boolean; info: string }[] = [];
function check(name: string, ok: boolean, info = "") {
  results.push({ name, ok, info });
  console.log(`${ok ? "✔" : "✘"} ${name}${ok || !info ? "" : `\n    ${info.slice(0, 500)}`}`);
}

// ---------- Escenario ----------

await new Promise<void>((resolve) => fake.listen(FAKE_PORT, "127.0.0.1", resolve));
{
  const admin = new pg.Client({ connectionString: ADMIN_URL });
  await admin.connect();
  await admin.query("DROP DATABASE IF EXISTS eveproy_live WITH (FORCE)");
  await admin.query("CREATE DATABASE eveproy_live");
  await admin.end();
  await runMigrations(DB_URL);
}
const core = createCore({ databaseUrl: DB_URL, poolSize: 2 });

const agent = spawn(join(AGENT_DIR, "node_modules/.bin/eve"), ["start", "--host", "127.0.0.1", "--port", String(AGENT_PORT)], {
  cwd: AGENT_DIR,
  env: {
    ...process.env,
    DATABASE_URL: DB_URL,
    WORKFLOW_POSTGRES_URL: WORKFLOW_URL,
    AGENT_WORKSPACE: join(work, "workspace"),
    EVE_SCHEDULES_DISABLED: "1",
    WORKFLOW_POSTGRES_WORKER_CONCURRENCY: "10",
    WORKFLOW_POSTGRES_MAX_POOL_SIZE: "12",
    TELEGRAM_BOT_TOKEN: "123:live",
    TELEGRAM_BOT_USERNAME: "eveproy_live_bot",
    TELEGRAM_WEBHOOK_SECRET_TOKEN: SECRET,
    TELEGRAM_API_BASE_URL: `http://127.0.0.1:${FAKE_PORT}`,
    PORT: String(AGENT_PORT),
    ALLOWED_TELEGRAM_IDS: String(OWNER),
  },
  stdio: ["ignore", "pipe", "pipe"],
});
let agentLog = "";
agent.stdout.on("data", (d) => (agentLog += d));
agent.stderr.on("data", (d) => (agentLog += d));

const product = async (pattern: RegExp) => (await core.inventory.listProducts()).find((p) => pattern.test(p.name));
const stockOf = async (pattern: RegExp) => (await product(pattern))?.variants.reduce((sum, v) => sum + v.stock, 0);

try {
  let healthy = false;
  for (let i = 0; i < 80 && !healthy; i++) {
    healthy = await fetch(`http://127.0.0.1:${AGENT_PORT}/eve/v1/health`).then((r) => r.ok, () => false);
    if (!healthy) await sleep(250);
  }
  if (!healthy) throw new Error(`agent did not start:\n${redact(agentLog.slice(-1500))}`);
  console.log(agentLog.split("\n").find((l) => l.includes("[model]")) ?? "[model] (no model line)");

  // 1. Onboarding
  await say("Hola! Tengo una ferretería en La Paz, Bolivia. Se llama Ferretería Don Pepe y cobro en bolivianos.", {
    reply: () => "Sí, así está bien",
  });
  for (let i = 0; i < 2 && !(await core.setup.getBusiness()); i++) await say("Sí, todo correcto. Adelante, configúralo.");
  const business = await core.setup.getBusiness();
  check(
    "onboarding configures a hardware store in BOB / La Paz",
    business?.type === "hardware_store" && business.currency === "BOB" && business.timezone === "America/La_Paz",
    JSON.stringify(business && { type: business.type, currency: business.currency, timezone: business.timezone, name: business.name }),
  );
  if (!business) throw new Error("onboarding failed; stopping");

  // 2. Productos por texto
  await say(
    "Agrega estos productos: martillo de uña 16 oz, lo vendo a 65 Bs, me cuesta 42 y tengo 10. Destornillador plano, lo vendo a 18, me cuesta 10 y tengo 3.",
  );
  const hammer = await product(/martillo/i);
  check("creates both products from one message", Boolean(hammer) && Boolean(await product(/destornillador/i)), (await core.inventory.listProducts()).map((p) => p.name).join(", "));
  check("hammer has price 65, cost 42, stock 10", hammer?.variants[0]?.price === 65 && hammer.variants[0].cost === 42 && hammer.variants[0].stock === 10, JSON.stringify(hammer?.variants));

  // 3. Venta
  await say("Vendí 2 martillos, me pagaron en efectivo");
  const [sale] = await core.sales.listSales({ limit: 5 });
  check("records the sale: 2 hammers, 130 Bs, cash", sale?.total === 130 && /efectivo/i.test(sale.paymentMethod ?? ""), JSON.stringify(sale && { total: sale.total, paymentMethod: sale.paymentMethod }));
  check("stock goes down to 8", (await stockOf(/martillo/i)) === 8, String(await stockOf(/martillo/i)));

  // 4. Foto de factura
  await turn(
    "📷 [foto de factura] Registra esta compra",
    message({ photo: [{ file_id: "photo-1", file_unique_id: "p1", width: 900, height: 620, file_size: 34406 }], caption: "Registra esta compra" }),
    { reply: () => "Sí, crea los productos nuevos" },
  );
  for (let i = 0; i < 2 && (await core.inventory.listPurchases()).length === 0; i++) await say("Sí, crea los que faltan y registra la compra.");
  const [purchase] = await core.inventory.listPurchases();
  check("records the invoice as one purchase with 3 lines", purchase?.lines.length === 3, JSON.stringify(purchase && { supplier: purchase.supplier, lines: purchase.lines.length }));
  check("the invoice hammers go to the existing product (8 + 12 = 20)", (await stockOf(/martillo/i)) === 20, String(await stockOf(/martillo/i)));
  check("new products from the invoice exist", Boolean(await product(/tornillo/i)) && Boolean(await product(/pintura|l[aá]tex/i)), (await core.inventory.listProducts()).map((p) => p.name).join(", "));

  // 5. Nota de voz
  const voice = await turn("🎤 [nota de voz] «¿Cuántos martillos me quedan en stock?»", message({ voice: { file_id: "voice-1", file_unique_id: "v1", duration: 3, mime_type: "audio/ogg" } }));
  check("answers the voice question with the real stock (20)", voice.bot.some((t) => /\b20\b/.test(t)), voice.bot.join(" / "));

  // 6. Reporte
  const report = await say("¿Cómo me fue hoy en ventas?");
  check("today's report mentions 130", report.bot.some((t) => /130/.test(t)), report.bot.join(" / "));

  // 7. Personalización
  const fieldsBefore = (await core.setup.listFields("product")).length;
  await say("Quiero anotar cuántos meses de garantía tiene cada producto", { reply: () => "Un número de meses, por ejemplo 6" });
  const fields = await core.setup.listFields("product");
  check("adds a custom product field for the warranty", fields.length > fieldsBefore && fields.some((f) => /garant/i.test(f.label)), fields.map((f) => f.label).join(", "));

  // 8. Corrección
  await say("Me equivoqué, anula la venta de los martillos");
  const voided = (await core.sales.listSales({ limit: 5 })).find((s) => s.id === sale?.id);
  check("voids the hammer sale", voided?.status === "voided", JSON.stringify(voided && { status: voided.status }));
  check("stock comes back (20 + 2 = 22)", (await stockOf(/martillo/i)) === 22, String(await stockOf(/martillo/i)));
} catch (error) {
  check("scenario ran to the end", false, redact(String(error)));
} finally {
  agent.kill("SIGTERM");
  await new Promise((resolve) => (agent.exitCode !== null ? resolve(null) : (agent.once("exit", resolve), setTimeout(resolve, 15_000))));
  fake.close();
  await core.close();
  rmSync(work, { recursive: true, force: true });
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  // LIVE_LOG=/ruta/archivo guarda el log completo del agente (sin secretos) para revisar errores.
  if (process.env.LIVE_LOG) writeFileSync(process.env.LIVE_LOG, redact(agentLog));
  const errors = agentLog.split("\n").filter((l) => /error|fail|warn/i.test(l)).slice(0, 25);
  if (errors.length > 0) console.log(`agent log (errors/warnings):\n${redact(errors.join("\n"))}`);
  process.exit(failed.length > 0 ? 1 : 0);
}
