/**
 * Prueba de punta a punta del agente, sin Telegram real ni proveedor de modelos.
 *
 *   Telegram falso (este archivo) ──webhook──▶ agente eve compilado (.output) ──▶ Postgres
 *            ▲                                         │
 *            └──────── sendMessage / getFile ──────────┘
 *
 * - El agente corre con LLM_PROVIDER=mock: un mensaje "mock: <tool> <json>" hace que llame
 *   esa herramienta y responda "RESULT <salida>". Así se prueba todo lo que NO es el modelo:
 *   canal, allowlist, notas de voz (ffmpeg + API de transcripción falsa), aprobaciones con
 *   botones, herramientas dinámicas por módulo y el núcleo de negocio.
 * - Requiere: `pnpm db:up`, `eve build` y ffmpeg en el PATH.
 *
 *   pnpm --filter @eveproy/agent test:e2e
 */
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { runMigrations } from "@eveproy/core/migrate";
import pg from "pg";

const AGENT_DIR = fileURLToPath(new URL("..", import.meta.url));
const ADMIN_URL = process.env.E2E_ADMIN_URL ?? "postgres://eveproy:eveproy@localhost:5433/eveproy";
const DB_NAME = "eveproy_e2e";
const DB_URL = ADMIN_URL.replace(/\/[^/]+$/, `/${DB_NAME}`);
// Cola de workflows propia: si se comparte con otro agente local (el simulador), sus workers se roban los turnos.
const WORKFLOW_DB = "workflow_e2e";
const WORKFLOW_URL = process.env.E2E_WORKFLOW_URL ?? ADMIN_URL.replace(/\/[^/]+$/, `/${WORKFLOW_DB}`);
const FAKE_PORT = Number(process.env.E2E_FAKE_PORT ?? 39180);
const AGENT_PORT = Number(process.env.E2E_AGENT_PORT ?? 39172);
const SECRET = "e2e-secret";
const OWNER = 111;

const work = mkdtempSync(join(tmpdir(), "eveproy-e2e-"));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const short = (s: string, n = 200) => (s.length > n ? `${s.slice(0, n)}…` : s);

// ---------- Telegram Bot API + Meta ASR falsos ----------

type Call = { method: string; body: any; at: number; messageId?: number };
const calls: Call[] = [];
const asrRequests: { request: any; audioHead: string }[] = [];
let asrTranscript = "";
let messageId = 1000;
/** En producción Telegram puede rechazar los widgets (INPUT_MEDIA_WIDGET_NOT_ALLOWED): el bot debe seguir en texto. */
let widgetsAllowed = true;

execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=440:duration=1", "-c:a", "libopus", join(work, "voice.ogg")]);
const voiceOgg = readFileSync(join(work, "voice.ogg"));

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
  if (url.startsWith("/file/bot") && url.includes("/photos/")) {
    // Basta con la cabecera JPEG: el modelo guionado no mira la imagen.
    res.writeHead(200, { "content-type": "image/jpeg" });
    return res.end(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64)]));
  }
  if (url.startsWith("/file/bot")) {
    res.writeHead(200, { "content-type": "audio/ogg" });
    return res.end(voiceOgg);
  }
  if (url === "/asr") {
    const form = await new Request("http://local", { method: "POST", headers: { "content-type": String(req.headers["content-type"]) }, body: new Uint8Array(raw) }).formData();
    const audio = Buffer.from(await (form.get("audio") as Blob).arrayBuffer());
    asrRequests.push({ request: JSON.parse(await (form.get("request") as Blob).text()), audioHead: audio.subarray(0, 4).toString("latin1") });
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify({ sessionId: "e2e", transcript: asrTranscript, audioDurationMs: 1000, turns: [] }));
  }
  let method = /^\/bot[^/]+\/(\w+)/.exec(url)?.[1] ?? url;
  let body: any = {};
  const type = String(req.headers["content-type"] ?? "");
  if (type.startsWith("multipart/form-data")) {
    const form = await new Request("http://local", { method: "POST", headers: { "content-type": type }, body: new Uint8Array(raw) }).formData();
    for (const [key, value] of form.entries()) {
      body[key] = typeof value === "string" ? value : { name: value.name, size: value.size, head: Buffer.from(await value.slice(0, 2).arrayBuffer()).toString("latin1") };
    }
  } else {
    try {
      body = raw.length > 0 ? JSON.parse(raw.toString()) : {};
    } catch {
      body = {};
    }
  }
  // Mensajes enriquecidos (sendRichMessage) cuentan como respuesta de texto: se registran como sendMessage.
  if (method === "sendRichMessage") {
    method = "sendMessage";
    body = { ...body, text: String(body.rich_message?.markdown ?? "").replace(/\\([$])/g, "$1") };
  }
  if (process.env.E2E_DUMP) console.log(new Date().toISOString().slice(14, 23), "[tg]", method, JSON.stringify(body).slice(0, 240));
  const call: Call = { method, body, at: Date.now() };
  calls.push(call);
  if (method === "sendWidget" && !widgetsAllowed) {
    res.writeHead(400, { "content-type": "application/json" });
    return res.end(JSON.stringify({ ok: false, error_code: 400, description: "Bad Request: INPUT_MEDIA_WIDGET_NOT_ALLOWED" }));
  }
  let result: unknown = true;
  if (method === "getFile") {
    const photo = String(body.file_id).startsWith("photo");
    result = { file_id: body.file_id, file_path: photo ? `photos/${body.file_id}.jpg` : "voice/file_1.oga", file_size: 68 };
  }
  if (method === "sendMessage" || method === "editMessageText" || method === "sendWidget" || method === "sendDocument" || method === "sendPhoto") {
    call.messageId = ++messageId;
    result = { message_id: call.messageId, date: Math.floor(Date.now() / 1000), chat: { id: Number(body.chat_id), type: "private" }, text: body.text };
  }
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify({ ok: true, result }));
});

// ---------- Base de datos limpia ----------

async function resetDatabase() {
  const admin = new pg.Client({ connectionString: ADMIN_URL });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS ${DB_NAME} WITH (FORCE)`);
  await admin.query(`CREATE DATABASE ${DB_NAME}`);
  if (!process.env.E2E_WORKFLOW_URL) {
    await admin.query(`DROP DATABASE IF EXISTS ${WORKFLOW_DB} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${WORKFLOW_DB}`);
  }
  await admin.end();
  if (!process.env.E2E_WORKFLOW_URL) {
    execFileSync(join(AGENT_DIR, "node_modules/.bin/bootstrap"), { env: { ...process.env, WORKFLOW_POSTGRES_URL: WORKFLOW_URL }, stdio: "ignore", timeout: 120_000 });
  }
  await runMigrations(DB_URL);
}

// ---------- Driver ----------

let updateId = 1;
async function post(update: object): Promise<number> {
  const response = await fetch(`http://127.0.0.1:${AGENT_PORT}/eve/v1/tg/updates`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": SECRET },
    body: JSON.stringify({ update_id: updateId++, ...update }),
  });
  return response.status;
}
function message(from: number, extra: object) {
  return {
    message: {
      message_id: ++messageId,
      date: Math.floor(Date.now() / 1000),
      chat: { id: from, type: "private" },
      from: { id: from, is_bot: false, first_name: "Test" },
      ...extra,
    },
  };
}
async function waitFor(pred: (c: Call) => boolean, since: number, ms = 25_000): Promise<Call | undefined> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const hit = calls.find((c) => c.at >= since && pred(c));
    if (hit) return hit;
    await sleep(150);
  }
  return undefined;
}
const isReply = (c: Call) => (c.method === "sendMessage" || c.method === "editMessageText") && typeof c.body.text === "string";
const isFinal = (c: Call) => isReply(c) && /^(RESULT|ECHO|NO_TOOL)/.test(c.body.text);
const isApproval = (c: Call) => c.method === "sendMessage" && Boolean(c.body.reply_markup?.inline_keyboard);

/**
 * La respuesta final de un mensaje puede llegar dos veces (el texto y luego su edición). La copia que llega tarde
 * no es la respuesta del mensaje siguiente: se ignora una respuesta igual a la anterior que llega poco después.
 */
let lastFinal: Call | undefined;
const repeated = (c: Call) => lastFinal !== undefined && (c === lastFinal || (c.body.text === lastFinal.body.text && c.at - lastFinal.at < 5000));
async function nextFinal(since: number): Promise<Call | undefined> {
  const hit = await waitFor((c) => isFinal(c) && !repeated(c), since);
  if (hit) lastFinal = hit;
  return hit;
}

/** Envía un mensaje del dueño y devuelve la respuesta final del agente. */
async function say(text: string): Promise<string> {
  const since = Date.now();
  await post(message(OWNER, { text }));
  return (await nextFinal(since))?.body.text ?? "(no reply)";
}

/** Envía un mensaje cuya herramienta pide aprobación, pulsa "Approve" y devuelve el resultado. `between` corre antes de pulsar. */
async function sayAndApprove(text: string, between?: () => Promise<unknown>): Promise<{ prompt: string; result: string }> {
  const since = Date.now();
  await post(message(OWNER, { text }));
  const ask = await waitFor((c) => isApproval(c) || (isFinal(c) && !repeated(c)), since);
  const button = (ask?.body.reply_markup?.inline_keyboard as { text: string; callback_data: string }[][] | undefined)
    ?.flat()
    .find((b) => /approve|aprobar/i.test(b.text));
  if (!button) return { prompt: "(no approval)", result: ask?.body.text ?? "(no reply)" };
  await between?.();
  const approvedAt = Date.now();
  await post({
    callback_query: {
      id: `cb-${approvedAt}`,
      from: { id: OWNER, is_bot: false, first_name: "Test" },
      chat_instance: "e2e",
      data: button.callback_data,
      message: { message_id: messageId, date: 0, chat: { id: OWNER, type: "private" } },
    },
  });
  return { prompt: ask!.body.text, result: (await nextFinal(approvedAt))?.body.text ?? "(no reply)" };
}

const results: { name: string; ok: boolean; info: string }[] = [];
function check(name: string, ok: boolean, info: string) {
  results.push({ name, ok, info: short(info) });
  console.log(`${ok ? "✔" : "✘"} ${name}${ok ? "" : `\n    ${short(info, 400)}`}`);
}

// ---------- Escenario ----------

await new Promise<void>((resolve) => fake.listen(FAKE_PORT, "127.0.0.1", resolve));
await resetDatabase();

const agent = spawn(join(AGENT_DIR, "node_modules/.bin/eve"), ["start", "--host", "127.0.0.1", "--port", String(AGENT_PORT)], {
  cwd: AGENT_DIR,
  env: {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    DATABASE_URL: DB_URL,
    WORKFLOW_POSTGRES_URL: WORKFLOW_URL,
    WORKFLOW_POSTGRES_WORKER_CONCURRENCY: "10",
    WORKFLOW_POSTGRES_MAX_POOL_SIZE: "12",
    AGENT_WORKSPACE: join(work, "workspace"),
    EVE_SCHEDULES_DISABLED: "1",
    LLM_PROVIDER: "mock",
    MODEL_API_KEY: "e2e",
    META_ASR_URL: `http://127.0.0.1:${FAKE_PORT}/asr`,
    TELEGRAM_BOT_TOKEN: "123:e2e",
    TELEGRAM_WEBHOOK_SECRET_TOKEN: SECRET,
    TELEGRAM_API_BASE_URL: `http://127.0.0.1:${FAKE_PORT}`,
    PORT: String(AGENT_PORT),
    ALLOWED_TELEGRAM_IDS: String(OWNER),
    ...(process.env.EVE_LOG_LEVEL ? { EVE_LOG_LEVEL: process.env.EVE_LOG_LEVEL } : {}),
  },
  stdio: ["ignore", "pipe", "pipe"],
});
let agentLog = "";
agent.stdout.on("data", (d) => ((agentLog += d), process.env.E2E_DUMP && process.stdout.write(`[agent] ${d}`)));
agent.stderr.on("data", (d) => ((agentLog += d), process.env.E2E_DUMP && process.stdout.write(`[agent] ${d}`)));

try {
  let healthy = false;
  for (let i = 0; i < 80 && !healthy; i++) {
    healthy = await fetch(`http://127.0.0.1:${AGENT_PORT}/eve/v1/health`).then((r) => r.ok, () => false);
    if (!healthy) await sleep(250);
  }
  check("agent is healthy", healthy, agentLog.slice(-500));

  // Canal
  {
    const since = Date.now();
    const status = await post(message(999, { text: "hola" }));
    const notice = await waitFor((c) => isReply(c) && /privado/.test(c.body.text), since, 8000);
    check("unknown user gets a private-bot notice and no session", status === 200 && Boolean(notice), notice?.body.text ?? "none");
    const badSecret = await fetch(`http://127.0.0.1:${AGENT_PORT}/eve/v1/tg/updates`, { method: "POST", body: "{}" });
    check("webhook without secret is rejected", badSecret.status === 401, String(badSecret.status));
  }

  // Onboarding
  {
    const reply = await say('mock: list_business_templates {"locale":"es"}');
    check("onboarding tools before setup", /hardware_store/.test(reply), reply);
    const hidden = await say('mock: search_products {"query":"martillo"}');
    check("module tools hidden before setup", /^NO_TOOL/.test(hidden), hidden);
    const { prompt, result } = await sayAndApprove(
      'mock: apply_business_template {"type":"hardware_store","locale":"es","currency":"BOB","timezone":"America/La_Paz","name":"Ferretería E2E"}',
    );
    check("apply_business_template asks approval in the user's language", /¿Armo "Ferretería E2E" como Ferretería en BOB \(America\/La_Paz\)\?/.test(prompt), prompt);
    check("apply_business_template runs after approval", /"ok":true/.test(result) && /Ferretería E2E/.test(result), result);
  }

  // Personalización
  {
    const { prompt, result } = await sayAndApprove('mock: add_custom_field {"entity":"product","label":"Proveedor","type":"text"}');
    check("add_custom_field asks approval", /Proveedor/.test(prompt), prompt);
    check("add_custom_field adds the field", /"ok":true/.test(result) && /"key":"proveedor"/.test(result), result);
    // Se ajusta en la primera llamada al modelo con el negocio ya configurado (la de apply_business_template).
    const menu = await waitFor((c) => c.method === "setMyCommands" && c.body.language_code === undefined, 0, 5000);
    const cleared = calls.some((c) => c.method === "deleteMyCommands" && c.body.language_code === "es");
    check("the / menu follows the business language", /Fijar el panel/.test(JSON.stringify(menu?.body ?? {})) && cleared, JSON.stringify(menu?.body ?? "no setMyCommands"));
  }

  // Inventario → venta → finanzas
  let variantId = "";
  {
    const { result } = await sayAndApprove(
      'mock: create_products {"products":[{"name":"Martillo de uña","category":"Herramientas manuales","unit":"unidad","stock":3,"price":45,"cost":30,"minStock":2,"attributes":{"proveedor":"Ferrosur"}}]}',
    );
    variantId = /"variantId":"([0-9a-f-]{36})"/.exec(result)?.[1] ?? "";
    check("create_products with a custom field", Boolean(variantId) && /Ferrosur/.test(result), result);
    const found = await say('mock: search_products {"query":"martiyo"}');
    check("fuzzy search tolerates typos", /Martillo de uña/.test(found), found);
    const sold = await say(`mock: record_sale {"lines":[{"variantId":"${variantId}","quantity":2}],"paymentMethod":"Efectivo"}`);
    check("record_sale returns the sale and a low-stock alert", /"ok":true/.test(sold) && /"lowStock":\[\{/.test(sold), sold);
    const blocked = await say(`mock: record_sale {"lines":[{"variantId":"${variantId}","quantity":5}]}`);
    check("sale without enough stock is blocked", /INSUFFICIENT_STOCK/.test(blocked), blocked);
    const since = Date.now();
    const orders = await say("mock: prepare_supplier_orders {}");
    const order = await waitFor((c) => c.method === "sendMessage" && /Pedido para Ferrosur/.test(String(c.body.text)), since, 5000);
    const share = order?.body.reply_markup?.inline_keyboard?.[0]?.[0]?.url ?? "";
    check(
      "supplier orders: one message per supplier with a WhatsApp button",
      /"sent":1/.test(orders) && /Martillo de uña/.test(String(order?.body.text)) && /^https:\/\/wa\.me\/\?text=Hola%20Ferrosur/.test(share),
      `${orders} | ${share.slice(0, 80)}`,
    );
    const money = await say("mock: finance_summary {}");
    check("the sale is recorded as income", /"income":90/.test(money), money);
    const { result: voided } = await sayAndApprove('mock: void_sale {"last":true,"reason":"error de prueba"}');
    check("void_sale reverses the sale", /"status":"voided"/.test(voided), voided);
    const after = await say("mock: finance_summary {}");
    check("voided sale leaves no income", /"income":0/.test(after), after);
  }

  // Precios en bloque, gastos fijos y Excel
  {
    const preview = await say('mock: preview_price_change {"category":"Herramientas manuales","percent":10,"roundTo":0.5}');
    check("price change preview does not save", /"changes":1/.test(preview) && /"newPrice":49\.5/.test(preview), preview);
    const { prompt, result } = await sayAndApprove('mock: apply_price_change {"category":"Herramientas manuales","percent":10,"roundTo":0.5}');
    check("price change asks first and applies", /\+10%/.test(prompt) && /"changed":1/.test(result), `${prompt} | ${result}`);
    // Si el precio cambia mientras la aprobación espera, no se pisa: se aplica solo lo que el dueño vio.
    const db = new pg.Client({ connectionString: DB_URL });
    await db.connect();
    let edited: string | undefined;
    const stale = await sayAndApprove('mock: apply_price_change {"category":"Herramientas manuales","percent":10}', async () => {
      edited = (await db.query("update inventory.variants set price = 50 where price = 49.5 returning id")).rows[0]?.id;
    });
    const kept = edited ? (await db.query("select price::float as p from inventory.variants where id = $1", [edited])).rows[0]?.p : null;
    check(
      "a price that changed while the approval waited is not overwritten",
      /49[.,]50\s*→\s*\D*54[.,]45/.test(stale.prompt) && /"code":"STALE"/.test(stale.result) && kept === 50,
      `${stale.prompt} | ${stale.result} | price ${kept}`,
    );
    if (edited) await db.query("update inventory.variants set price = 49.5 where id = $1", [edited]);
    await db.end();
    const fixed = await sayAndApprove('mock: add_recurring_expense {"description":"Alquiler del local","amount":2500,"category":"Alquiler","dayOfMonth":5}');
    check("fixed expense is set up after approval", /Alquiler del local/.test(fixed.prompt) && /"nextOn":"\d{4}-\d{2}-05"/.test(fixed.result), `${fixed.prompt} | ${fixed.result}`);
    const since = Date.now();
    const exported = await say('mock: export_excel {"report":"all"}');
    const file = await waitFor((c) => c.method === "sendDocument", since, 5000);
    check(
      "excel export arrives as a .xlsx file",
      /"sent":true/.test(exported) && /^reporte_.*\.xlsx$/.test(String(file?.body.document?.name)) && file?.body.document?.head === "PK",
      `${exported.slice(0, 160)} | ${JSON.stringify(file?.body ?? null).slice(0, 160)}`,
    );
  }

  // Asistente personal: pendientes con aviso, memoria, documentos, retiros y metas
  {
    const noteAt = Date.now();
    const added = await say('mock: add_note {"text":"Llamar a Ferrosur","dueTime":"23:59"}');
    const liked = await waitFor((c) => c.method === "setMessageReaction" && c.body.reaction?.[0]?.emoji === "👍", noteAt, 5000);
    check("saving a to-do marks the message with 👍", Boolean(liked), JSON.stringify(calls.filter((c) => c.at >= noteAt && c.method === "setMessageReaction").map((c) => c.body)));
    check("add_note saves a task with a reminder", /"number":1/.test(added) && /"remind":true/.test(added) && /"dueTime":"23:59"/.test(added), added);
    const today = await say('mock: list_notes {"view":"today"}');
    check("list_notes shows today's tasks", /Llamar a Ferrosur/.test(today), today);

    // El botón ✅ Hecho de un aviso llega como callback_query y lo maneja el canal, sin pasar por el modelo.
    const since = Date.now();
    await post({
      callback_query: {
        id: `cb-note-${since}`,
        from: { id: OWNER, is_bot: false, first_name: "Test" },
        chat_instance: "e2e",
        data: "nt:d:1",
        message: { message_id: 999, date: 0, chat: { id: OWNER, type: "private" }, text: "⏰ Recordatorio · 23:59\nLlamar a Ferrosur" },
      },
    });
    const answered = await waitFor((c) => c.method === "answerCallbackQuery" && c.body.callback_query_id === `cb-note-${since}`, since, 8000);
    const edited = await waitFor((c) => c.method === "editMessageText" && c.body.message_id === 999, since, 8000);
    check("reminder Done button closes the task", /Hecho|Done/.test(String(answered?.body.text)) && /Hecho|Done/.test(String(edited?.body.text)), JSON.stringify(answered?.body ?? null));
    const done = await say('mock: list_notes {"view":"done"}');
    check("the task shows as done", /Llamar a Ferrosur/.test(done) && /"status":"done"/.test(done), done);

    const remembered = await say('mock: memory__remember {"text":"Los sábados cierro a las 14:00"}');
    check("memory remembers a fact", /"ok":true/.test(remembered) && /sábados/.test(remembered), remembered);
    const forgotten = await say('mock: memory__forget {"query":"sábados"}');
    check("memory forgets it", /"forgotten"/.test(forgotten), forgotten);

    // Foto de una factura: queda guardada como documento #1 y el agente la archiva y la reenvía.
    const photoAt = Date.now();
    await post(message(OWNER, { caption: "mock: save_document {\"title\":\"Factura Ferrosur\",\"kind\":\"invoice\",\"tags\":[\"ferrosur\"]}", photo: [{ file_id: "photo-e2e-1", file_unique_id: "uniq-photo-1", width: 800, height: 600, file_size: 68 }] }));
    const filed = (await nextFinal(photoAt))?.body.text ?? "(no reply)";
    check("a photo is kept and filed as a document", /"filed":true/.test(filed) && /Factura Ferrosur/.test(filed), filed);
    const found = await say('mock: find_documents {"query":"factura ferrosur"}');
    check("find_documents finds it", /"number":1/.test(found) && /Factura Ferrosur/.test(found) && !/photo-e2e-1/.test(found), found);
    const resendAt = Date.now();
    const resent = await say('mock: send_document {"number":1}');
    const photo = await waitFor((c) => c.method === "sendPhoto", resendAt, 5000);
    check("send_document sends the original file back", /"sent":true/.test(resent) && photo?.body.photo === "photo-e2e-1", `${resent} | ${JSON.stringify(photo?.body ?? null)}`);

    // La respuesta de send_document puede llegar dos veces (texto y luego su edición): se espera a que termine.
    await new Promise((r) => setTimeout(r, 2000));
    // Historial: el canal copia cada mensaje y su respuesta; search_history los encuentra después,
    // sin devolver el mensaje que se está respondiendo, y busca también en pendientes y documentos.
    await say("La patente municipal la pagué el lunes en la alcaldía");
    const recalled = await say('mock: search_history {"query":"patente alcaldia","sources":["chat"]}');
    check(
      "search_history finds an earlier chat message with the bot's answer",
      /"who":"owner"/.test(recalled) && /La patente municipal la pagué/.test(recalled) && /"context":"ECHO La patente/.test(recalled),
      recalled,
    );
    check("search_history leaves out the current turn", !/mock: search_history/.test(recalled), recalled);
    const records = await say('mock: search_history {"query":"ferrosur","sources":["note","document"]}');
    check("search_history also finds to-dos and documents", /"source":"note"/.test(records) && /"source":"document"/.test(records), records);

    // Tareas programadas: eve genera schedule__tasks__* sobre nuestro proveedor en Postgres. Crear pide aprobación;
    // una corrida abre una conversación nueva en el chat del dueño con "[scheduled_task] …".
    const plan = await sayAndApprove(
      'mock: schedule__tasks__create {"name":"ventas-semanales","expression":{"type":"cron","cron":"0 18 * * 5"},"payload":{"task":"Mándame las ventas de la semana"}}',
    );
    const taskName = /"name":"(ventas-semanales--[^"]+)"/.exec(plan.result)?.[1];
    check("a scheduled task is created after approval", Boolean(taskName) && /"state":"active"/.test(plan.result), `${plan.prompt} | ${plan.result}`);
    check("a task without timezone runs in the business timezone", /"timezone":"America\/La_Paz"/.test(plan.result), plan.result);
    check("the approval says what the task does and when", /Mándame las ventas de la semana/.test(plan.prompt) && /Cada viernes a las 18:00/.test(plan.prompt), plan.prompt);
    const listed = await say("mock: schedule__tasks__list {}");
    check("scheduled tasks are listed", Boolean(taskName) && listed.includes(taskName!), listed);
    const wrongCron = await say('mock: schedule__tasks__create {"name":"x","expression":{"type":"cron","cron":"0 9 * * MON"},"payload":{"task":"revisar stock"}}');
    check("a cron with day names is refused before asking", !/^RESULT \{"name"/.test(wrongCron) && /MON|names|numbers/i.test(wrongCron), wrongCron);
    const runAt = Date.now();
    const ran = await sayAndApprove(`mock: schedule__tasks__invoke {"name":"${taskName}"}`);
    const delivered = await waitFor((c) => isReply(c) && /^ECHO \[scheduled_task\] ventas-semanales: Mándame las ventas/.test(c.body.text), runAt, 20_000);
    check("running a task sends it to the owner's chat", Boolean(delivered), `${ran.result} | ${delivered?.body.text ?? "(nothing)"}`);
    const paused = await sayAndApprove(`mock: schedule__tasks__disable {"name":"${taskName}"}`);
    check("a scheduled task can be paused", /"state":"inactive"/.test(paused.result), paused.result);
    await new Promise((r) => setTimeout(r, 1500));

    const goal = await sayAndApprove('mock: create_savings_goal {"name":"Moto","target":5000}');
    check("a savings goal is created after approval", /Moto/.test(goal.prompt) && /"target":5000/.test(goal.result), `${goal.prompt} | ${goal.result}`);
    const draw = await say('mock: record_owner_draw {"amount":300,"goal":"moto"}');
    check("an owner withdrawal goes to the goal", /"amount":300/.test(draw) && /"saved":300/.test(draw), draw);
    const mine = await say("mock: owner_money {}");
    check("owner_money separates withdrawals from profit", /"withdrawn":300/.test(mine) && /"safeToWithdraw"/.test(mine), mine);
    const summary = await say("mock: finance_summary {}");
    check("a withdrawal is not an expense", /"ownerDraws":300/.test(summary), summary);
  }

  // Widgets: panel fijado y caja rápida (venta con un toque, por widget_query)
  {
    let since = Date.now();
    await post(message(OWNER, { text: "/panel" }));
    const panel = await waitFor((c) => c.method === "sendWidget", since, 10_000);
    const pinned = await waitFor((c) => c.method === "pinChatMessage", since, 5000);
    check("/panel sends the live panel widget and pins it", Boolean(panel && pinned) && /"s":/.test(String(panel?.body.chat_data)), String(panel?.body.chat_data ?? "no widget"));

    since = Date.now();
    await post(message(OWNER, { text: "/caja" }));
    const pos = await waitFor((c) => c.method === "sendWidget" && /Martillo/.test(String(c.body.chat_data)), since, 10_000);
    check("/caja sends the quick-sale widget with the products", Boolean(pos), String(pos?.body.chat_data ?? "no widget"));
    const posId = pos?.messageId;
    since = Date.now();
    await post({
      widget_query: { id: "wq-1", from: { id: OWNER, is_bot: false, first_name: "Test" }, chat: { id: OWNER, type: "private" }, message_id: posId, data: "s:0:0x1", type: "tap" },
    });
    const answered = await waitFor((c) => c.method === "answerWidgetQuery", since, 10_000);
    check("a tap on the quick-sale widget records the sale", /"n":\d+/.test(String(answered?.body.data)), String(answered?.body.data ?? "no answer"));
    const money = await say("mock: finance_summary {}");
    // Precio ya subido 10% por apply_price_change (45 → 49,50).
    check("the quick sale is booked as income at the new price", /"income":49.5/.test(money), money);
  }

  // Sin widgets (Telegram responde INPUT_MEDIA_WIDGET_NOT_ALLOWED): panel, gráficos y caja siguen en texto
  {
    widgetsAllowed = false;
    let since = Date.now();
    await post(message(OWNER, { text: "/panel" }));
    const panel = await waitFor((c) => c.method === "sendMessage" && c.body.parse_mode === "HTML" && /Hoy|Today/.test(String(c.body.text)), since, 10_000);
    const pinned = await waitFor((c) => c.method === "pinChatMessage" && c.body.message_id === panel?.messageId, since, 5000);
    check("without widgets, /panel pins a text panel", Boolean(panel && pinned), String(panel?.body.text ?? "no panel"));

    since = Date.now();
    await post(message(OWNER, { text: "/graficos" }));
    const chart = await waitFor((c) => c.method === "sendMessage" && /```/.test(String(c.body.text)), since, 10_000);
    check("without widgets, /graficos sends a text chart", Boolean(chart), String(chart?.body.text ?? "no chart"));

    since = Date.now();
    await post(message(OWNER, { text: "/caja" }));
    const pos = await waitFor((c) => c.method === "sendMessage" && /Martillo/.test(String(c.body.text)), since, 10_000);
    check("without widgets, /caja explains how to record sales by message", Boolean(pos), String(pos?.body.text ?? "no message"));

    since = Date.now();
    await say(`mock: record_sale {"lines":[{"variantId":"${variantId}","quantity":1}],"paymentMethod":"Efectivo"}`);
    const edited = await waitFor((c) => c.method === "editMessageText" && c.body.message_id === panel?.messageId, since, 10_000);
    check("without widgets, a sale updates the pinned text panel", Boolean(edited) && /\d+ (ventas|sales)|1 (venta|sale)/.test(String(edited?.body.text)), String(edited?.body.text ?? "no edit"));
    widgetsAllowed = true;
  }

  // Nota de voz
  {
    asrTranscript = 'mock: search_products {"query":"martillo"}';
    const since = Date.now();
    await post(message(OWNER, { voice: { file_id: "voice-1", file_unique_id: "v1", duration: 1, mime_type: "audio/ogg" } }));
    const reply = (await nextFinal(since))?.body.text ?? "(no reply)";
    const asr = asrRequests.at(-1);
    check("voice note is converted to WAV for the ASR API", asr?.audioHead === "RIFF" && asr.request.audioEncoding === "WAV", JSON.stringify(asr));
    check("the transcript reaches the agent as the user's message", /Martillo de uña/.test(reply), reply);
  }
} finally {
  agent.kill("SIGTERM");
  await new Promise((resolve) => (agent.exitCode !== null ? resolve(null) : (agent.once("exit", resolve), setTimeout(resolve, 15_000))));
  fake.close();
  rmSync(work, { recursive: true, force: true });
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length > 0) {
    const errors = agentLog.split("\n").filter((l) => /error|fail/i.test(l)).slice(0, 20);
    if (errors.length > 0) console.log(`agent log:\n${errors.join("\n")}`);
  }
  process.exit(failed.length > 0 ? 1 : 0);
}
