"use client";

import { useEffect, useState } from "react";

type WebApp = { initData?: string; ready?: () => void; expand?: () => void; languageCode?: string; initDataUnsafe?: { user?: { language_code?: string } } };
declare global {
  interface Window {
    Telegram?: { WebApp?: WebApp };
  }
}

const SDK = "https://telegram.org/js/telegram-web-app.js";
/** Un solo intento de login por carga (en desarrollo React monta los efectos dos veces). */
let attempt: Promise<Response | null> | null = null;

function loadSdk(): Promise<WebApp | undefined> {
  if (window.Telegram?.WebApp) return Promise.resolve(window.Telegram.WebApp);
  return new Promise((resolve) => {
    const script = document.createElement("script");
    script.src = SDK;
    script.onload = () => resolve(window.Telegram?.WebApp);
    script.onerror = () => resolve(undefined);
    document.head.append(script);
    setTimeout(() => resolve(window.Telegram?.WebApp), 4000);
  });
}

/** El initData viene del SDK; si el SDK no carga, Telegram también lo deja en el hash de la URL. */
function readInitData(app: WebApp | undefined): string {
  if (app?.initData) return app.initData;
  return new URLSearchParams(window.location.hash.slice(1)).get("tgWebAppData") ?? "";
}

export function TelegramLogin() {
  const [state, setState] = useState<"loading" | "outside" | "denied" | "error">("loading");
  const en = typeof navigator !== "undefined" && navigator.language.startsWith("en");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const app = await loadSdk();
      app?.ready?.();
      app?.expand?.();
      const initData = readInitData(app);
      if (!initData) return !cancelled && setState("outside");
      attempt ??= fetch("/api/tg-auth", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ initData }) }).catch(() => null);
      const response = await attempt;
      if (cancelled) return;
      if (response?.ok) window.location.replace("/");
      else setState(response?.status === 403 ? "denied" : "error");
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const text = {
    loading: en ? "Opening your panel…" : "Abriendo tu panel…",
    outside: en ? "Open this page from the bot's Panel button in Telegram." : "Abre esta página desde el botón Panel del bot en Telegram.",
    denied: en ? "This Telegram account can't see this business." : "Esta cuenta de Telegram no tiene acceso a este negocio.",
    error: en ? "Couldn't sign you in. Close and open the panel again." : "No se pudo entrar. Cierra y vuelve a abrir el panel.",
  }[state];

  return (
    <div className="flex flex-col items-center gap-3" role="status" aria-live="polite">
      {state === "loading" ? <span aria-hidden className="size-6 animate-spin rounded-full border-2 border-line border-t-ink" /> : null}
      <p className="text-[15px] text-ink-2">{text}</p>
      {state === "outside" ? (
        <a href="/login" className="inline-flex min-h-11 items-center text-[15px] underline">
          {en ? "Sign in with password" : "Entrar con contraseña"}
        </a>
      ) : null}
    </div>
  );
}
