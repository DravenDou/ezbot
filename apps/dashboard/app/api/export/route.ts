import { NextResponse, type NextRequest } from "next/server";
import type { ExportReport } from "@eveproy/core";
import { core } from "@/lib/core.ts";

export const dynamic = "force-dynamic";

const REPORTS: ExportReport[] = ["inventory", "sales", "finance", "purchases", "all"];
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

function params(request: NextRequest) {
  const q = request.nextUrl.searchParams;
  const report = (REPORTS.includes(q.get("report") as ExportReport) ? q.get("report") : "inventory") as ExportReport;
  const date = (v: string | null) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);
  return { report, from: date(q.get("from")), to: date(q.get("to")) };
}

/** Descarga el Excel (fuera de Telegram). La sesión la exige proxy.ts. */
export async function GET(request: NextRequest) {
  const { report, from, to } = params(request);
  const out = await core().insights.exportXlsx(report, { from, to });
  return new Response(new Uint8Array(out.file), {
    headers: {
      "content-type": XLSX,
      "content-disposition": `attachment; filename="${out.filename}"`,
      "cache-control": "no-store",
    },
  });
}

/**
 * Dentro de Telegram la Mini App no descarga archivos como un navegador: el bot manda el Excel al chat del
 * dueño, donde se abre y se comparte como cualquier archivo.
 */
export async function POST(request: NextRequest) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const business = await core().setup.getBusiness();
  if (!token || !business?.ownerChatId) return NextResponse.json({ error: "not_configured" }, { status: 503 });
  const { report, from, to } = params(request);
  const out = await core().insights.exportXlsx(report, { from, to });
  const form = new FormData();
  form.set("chat_id", business.ownerChatId);
  form.set("caption", `📊 ${out.sheets.map((s) => s.name).join(" · ")}`);
  form.set("document", new Blob([new Uint8Array(out.file)], { type: XLSX }), out.filename);
  const base = (process.env.TELEGRAM_API_BASE_URL ?? "https://api.telegram.org").replace(/\/$/, "");
  const sent = await fetch(`${base}/bot${token}/sendDocument`, { method: "POST", body: form, signal: AbortSignal.timeout(60_000) })
    .then((r) => r.json() as Promise<{ ok: boolean; description?: string }>)
    .catch((error: unknown) => ({ ok: false, description: error instanceof Error ? error.message : String(error) }));
  if (!sent.ok) return NextResponse.json({ error: sent.description ?? "telegram_error" }, { status: 502 });
  return NextResponse.json({ ok: true, file: out.filename });
}
