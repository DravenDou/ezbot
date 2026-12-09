"use client";

import { useEffect } from "react";

type WebApp = {
  ready?: () => void;
  expand?: () => void;
  disableVerticalSwipes?: () => void;
  setHeaderColor?: (color: string) => void;
  setBackgroundColor?: (color: string) => void;
  isVersionAtLeast?: (v: string) => boolean;
};

/**
 * Dentro de Telegram (Mini App) el dashboard se comporta como app nativa: pantalla completa, sin cerrarse
 * al deslizar sobre los gráficos y con la barra superior del mismo color que el panel. Fuera de Telegram no hace nada.
 */
export function TelegramShell() {
  useEffect(() => {
    const w = window as typeof window & { TelegramWebviewProxy?: unknown; Telegram?: { WebApp?: WebApp } };
    const inside = Boolean(w.TelegramWebviewProxy) || sessionStorage.getItem("__telegram__initParams") !== null || window.location.hash.includes("tgWebApp");
    if (!inside) return;
    const apply = () => {
      const app = w.Telegram?.WebApp;
      if (!app) return;
      app.ready?.();
      app.expand?.();
      if (app.isVersionAtLeast?.("7.7")) app.disableVerticalSwipes?.();
      const bg = getComputedStyle(document.body).backgroundColor;
      const hex = toHex(bg);
      if (hex && app.isVersionAtLeast?.("6.1")) {
        app.setHeaderColor?.(hex);
        app.setBackgroundColor?.(hex);
      }
    };
    if (w.Telegram?.WebApp) return apply();
    const script = document.createElement("script");
    script.src = "https://telegram.org/js/telegram-web-app.js";
    script.onload = apply;
    document.head.append(script);
  }, []);
  return null;
}

function toHex(color: string): string | null {
  const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(color);
  if (!m) return null;
  return `#${[m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, "0")).join("")}`;
}
