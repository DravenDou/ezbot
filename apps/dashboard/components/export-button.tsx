"use client";

import { Check, FileSpreadsheet, LoaderCircle, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { haptic } from "./telegram-shell.tsx";

type Labels = { download: string; toChat: string; sending: string; sent: string; failed: string };

/** Dentro de Telegram (Mini App) hay initData firmado: ahí el archivo se manda al chat en vez de descargarse. */
function insideTelegram(): boolean {
  const app = (window as typeof window & { Telegram?: { WebApp?: { initData?: string } } }).Telegram?.WebApp;
  return Boolean(app?.initData);
}

/**
 * Excel del negocio. En el navegador es una descarga normal; en la Mini App de Telegram el bot manda el
 * archivo al chat (Telegram no deja descargar desde la Mini App como un navegador).
 */
export function ExportButton({ report, labels }: { report: "inventory" | "sales" | "finance" | "purchases" | "all"; labels: Labels }) {
  const [telegram, setTelegram] = useState(false);
  const [state, setState] = useState<"idle" | "sending" | "sent" | "failed">("idle");
  useEffect(() => setTelegram(insideTelegram()), []);
  useEffect(() => {
    if (state !== "sent" && state !== "failed") return;
    const id = setTimeout(() => setState("idle"), 3000);
    return () => clearTimeout(id);
  }, [state]);

  const base =
    "press inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full border border-line bg-surface px-4 text-[13px] font-medium text-ink-2 hover:border-line-strong hover:text-ink";
  const href = `/api/export?report=${report}`;

  if (!telegram) {
    return (
      <a href={href} download className={base}>
        <FileSpreadsheet aria-hidden className="size-4" />
        {labels.download}
      </a>
    );
  }

  const send = async () => {
    if (state === "sending") return;
    haptic();
    setState("sending");
    const ok = await fetch(href, { method: "POST" })
      .then((r) => r.ok)
      .catch(() => false);
    setState(ok ? "sent" : "failed");
  };

  const icon =
    state === "sending" ? (
      <LoaderCircle aria-hidden className="size-4 animate-spin motion-reduce:animate-none" />
    ) : state === "sent" ? (
      <Check aria-hidden className="size-4 text-good-text" />
    ) : state === "failed" ? (
      <TriangleAlert aria-hidden className="size-4 text-critical-text" />
    ) : (
      <FileSpreadsheet aria-hidden className="size-4" />
    );
  const text = { idle: labels.toChat, sending: labels.sending, sent: labels.sent, failed: labels.failed }[state];
  return (
    <button type="button" onClick={send} disabled={state === "sending"} aria-live="polite" className={base}>
      {icon}
      {text}
    </button>
  );
}
