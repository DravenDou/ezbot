/**
 * Revisa que cada widget quepa en el límite de Telegram (4096 bytes con zlib nivel 9).
 * El zlib de Node puede diferir unos bytes del que cuenta Telegram, así que se exige un margen.
 *   node scripts/check-widgets.ts [carpeta]   escribe además cada widget como .html para abrirlo en el navegador
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { WIDGET_HTML } from "../agent/lib/widgets/html.ts";

const LIMIT = 4096;
const MARGIN = 150;
const out = process.argv[2];
if (out) mkdirSync(out, { recursive: true });

let failed = false;
for (const [kind, html] of Object.entries(WIDGET_HTML)) {
  const raw = Buffer.byteLength(html);
  const packed = deflateSync(Buffer.from(html), { level: 9 }).byteLength;
  const ok = raw <= 32768 && packed <= LIMIT - MARGIN;
  failed ||= !ok;
  console.log(`${ok ? "✔" : "✘"} ${kind.padEnd(9)} ${String(raw).padStart(6)} bytes, ${String(packed).padStart(5)} compressed`);
  if (out) writeFileSync(join(out, `${kind}.html`), html);
}
process.exit(failed ? 1 : 0);
