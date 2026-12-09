"use client";

import { useEffect } from "react";

type WebApp = {
  colorScheme?: "light" | "dark";
  ready?: () => void;
  expand?: () => void;
  disableVerticalSwipes?: () => void;
  setHeaderColor?: (color: string) => void;
  setBackgroundColor?: (color: string) => void;
  setBottomBarColor?: (color: string) => void;
  isVersionAtLeast?: (v: string) => boolean;
  onEvent?: (event: string, handler: () => void) => void;
  HapticFeedback?: { selectionChanged?: () => void };
};

function telegramApp(): WebApp | undefined {
  if (typeof window === "undefined") return undefined;
  return (window as typeof window & { Telegram?: { WebApp?: WebApp } }).Telegram?.WebApp;
}

/** Un toque corto del teléfono al cambiar de pestaña o filtro (solo dentro de Telegram). */
export function haptic() {
  try {
    const app = telegramApp();
    if (app?.isVersionAtLeast?.("6.1")) app.HapticFeedback?.selectionChanged?.();
  } catch {
    // Fuera de Telegram o en una versión sin vibración: no pasa nada.
  }
}

/**
 * Dentro de Telegram (Mini App) el dashboard se comporta como app nativa: pantalla completa, sin cerrarse
 * al deslizar sobre los gráficos, con el tema claro u oscuro de la app y la barra superior del mismo color
 * que el panel. Fuera de Telegram no hace nada.
 */
export function TelegramShell() {
  useEffect(() => {
    const w = window as typeof window & { TelegramWebviewProxy?: unknown; Telegram?: { WebApp?: WebApp } };
    const inside = Boolean(w.TelegramWebviewProxy) || sessionStorage.getItem("__telegram__initParams") !== null || window.location.hash.includes("tgWebApp");
    if (!inside) return;
    const paint = (app: WebApp) => {
      if (app.colorScheme) document.documentElement.dataset.theme = app.colorScheme;
      // El color se lee después de aplicar el tema.
      requestAnimationFrame(() => {
        const hex = toHex(getComputedStyle(document.body).backgroundColor);
        if (!hex || !app.isVersionAtLeast?.("6.1")) return;
        app.setHeaderColor?.(hex);
        app.setBackgroundColor?.(hex);
        if (app.isVersionAtLeast?.("7.10")) app.setBottomBarColor?.(hex);
      });
    };
    const apply = () => {
      const app = w.Telegram?.WebApp;
      if (!app) return;
      app.ready?.();
      app.expand?.();
      if (app.isVersionAtLeast?.("7.7")) app.disableVerticalSwipes?.();
      paint(app);
      app.onEvent?.("themeChanged", () => paint(app));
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
