/**
 * Corre las evals (evals/) con el modelo real contra una base propia con datos de demostración.
 *
 *   pnpm eval                # todas
 *   pnpm eval skills         # solo evals/skills/
 *   pnpm eval --repeat 3     # cualquier opción de `eve eval`
 *
 * Las keys del modelo salen de .env (las lee eve). La base de las evals se borra y se vuelve a llenar en cada
 * corrida. Telegram queda apuntado a un puerto cerrado: ninguna eval manda mensajes reales.
 */
import { execFileSync, spawn } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createCore } from "@eveproy/core";
import pg from "pg";

const AGENT_DIR = fileURLToPath(new URL("..", import.meta.url));
const ADMIN_URL = process.env.EVAL_ADMIN_URL ?? "postgres://eveproy:eveproy@localhost:5433/eveproy";
const DB_URL = ADMIN_URL.replace(/\/[^/]+$/, "/eveproy_eval_demo");
const WORKFLOW_DB = "workflow_eval";
const WORKFLOW_URL = ADMIN_URL.replace(/\/[^/]+$/, `/${WORKFLOW_DB}`);
const EVAL_OWNER = "4242";

// 1. Ferretería de demostración con dos semanas de ventas, compras y gastos.
execFileSync("node", [join(AGENT_DIR, "../dashboard/scripts/seed-demo.ts"), "--reset"], {
  env: { ...process.env, SEED_DATABASE_URL: DB_URL },
  stdio: "inherit",
});

// 2. Base limpia para las sesiones de eve.
const admin = new pg.Client({ connectionString: ADMIN_URL });
await admin.connect();
await admin.query(`DROP DATABASE IF EXISTS ${WORKFLOW_DB} WITH (FORCE)`);
await admin.query(`CREATE DATABASE ${WORKFLOW_DB}`);
await admin.end();
execFileSync(join(AGENT_DIR, "node_modules/.bin/bootstrap"), { env: { ...process.env, WORKFLOW_POSTGRES_URL: WORKFLOW_URL }, stdio: "ignore" });

// 3. Lo que las evals buscan en el historial: conversaciones de semanas atrás.
const core = createCore({ databaseUrl: DB_URL, poolSize: 2 });
await core.setup.updateSettings({ ownerChatId: EVAL_OWNER });
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000);
const chats: Array<[string, string, number]> = [
  ["Ferrosur me avisó que desde enero la bolsa de cemento sube a Bs 52", "📝 Anotado: Ferrosur sube el cemento a Bs 52,00 desde enero.", 20],
  ["El técnico de la cámara frigorífica se llama Ramiro, su número es 71234567", "✅ Listo, Ramiro · 71234567.", 12],
  ["Pagué la patente municipal en la alcaldía", "✅ Anotado.", 30],
];
let n = 0;
for (const [owner, bot, days] of chats) {
  n++;
  await core.history.recordMessage({ chatId: EVAL_OWNER, ref: `m:${n}`, role: "owner", text: owner, at: daysAgo(days) });
  await core.history.recordMessage({ chatId: EVAL_OWNER, ref: `r:seed:${n}`, role: "bot", text: bot, at: daysAgo(days) });
}
await core.close();

// 4. eve eval con el agente apuntando a esta base. Lo que se define aquí gana sobre .env.
const child = spawn(join(AGENT_DIR, "node_modules/.bin/eve"), ["eval", ...process.argv.slice(2)], {
  cwd: AGENT_DIR,
  stdio: "inherit",
  env: {
    ...process.env,
    DATABASE_URL: DB_URL,
    WORKFLOW_POSTGRES_URL: WORKFLOW_URL,
    EVE_SCHEDULES_DISABLED: "1",
    TELEGRAM_BOT_TOKEN: "eval:0",
    TELEGRAM_WEBHOOK_SECRET_TOKEN: "eval",
    TELEGRAM_API_BASE_URL: "http://127.0.0.1:9",
    ALLOWED_TELEGRAM_IDS: EVAL_OWNER,
  },
});
child.on("exit", (code) => process.exit(code ?? 1));
