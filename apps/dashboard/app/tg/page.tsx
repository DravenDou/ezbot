import type { Metadata, Viewport } from "next";
import { TelegramLogin } from "./telegram-login.tsx";

export const metadata: Metadata = { title: "ezbot · Panel" };
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover" };

/** Entrada de la Mini App (botón "Panel" del bot): valida initData y pasa al dashboard sin contraseña. */
export default function TelegramEntry() {
  return (
    <main className="grid min-h-dvh place-items-center p-6 text-center">
      <TelegramLogin />
    </main>
  );
}
