import { LogOut } from "lucide-react";
import Link from "next/link";
import { connection } from "next/server";
import type { ReactNode } from "react";
import { LiveBadge, LiveProvider } from "@/components/live.tsx";
import { NavLinks } from "@/components/nav-links.tsx";
import { TelegramShell } from "@/components/telegram-shell.tsx";
import { core } from "@/lib/core.ts";
import { t } from "@/lib/i18n.ts";
import { logout } from "../login/actions.ts";

export default async function AppLayout({ children }: { children: ReactNode }) {
  await connection();
  const business = await core().setup.getBusiness();
  const d = t(business?.locale);
  const links = [{ href: "/", label: d.overview }, ...(business?.modules.includes("inventory") ? [{ href: "/inventory", label: d.inventory }] : [])];

  return (
    <LiveProvider>
      <TelegramShell />
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
          <Link href="/" className="flex items-baseline gap-2">
            <span className="font-semibold">{business?.name || "ezbot"}</span>
            {business ? <span className="text-xs text-ink-2">{business.modules.map((m) => d.modules[m] ?? m).join(" · ")}</span> : null}
          </Link>
          <NavLinks links={links} />
          <div className="ml-auto flex items-center gap-3">
            <LiveBadge labels={{ live: d.live, reconnecting: d.reconnecting }} />
            <form action={logout}>
              <button type="submit" className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-ink-2 hover:bg-wash hover:text-ink">
                <LogOut aria-hidden className="size-3.5" />
                {d.logout}
              </button>
            </form>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-4 py-6">{children}</main>
    </LiveProvider>
  );
}
