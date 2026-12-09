import { LogOut } from "lucide-react";
import Link from "next/link";
import { connection } from "next/server";
import type { ReactNode } from "react";
import { LiveBadge, LiveProvider } from "@/components/live.tsx";
import { NavLinks, TabBar } from "@/components/nav-links.tsx";
import { TelegramShell } from "@/components/telegram-shell.tsx";
import { core } from "@/lib/core.ts";
import { t } from "@/lib/i18n.ts";
import { logout } from "../login/actions.ts";

export default async function AppLayout({ children }: { children: ReactNode }) {
  await connection();
  const business = await core().setup.getBusiness();
  const d = t(business?.locale);
  const links = [
    { href: "/", label: d.overview, icon: "overview" as const },
    ...(business?.modules.includes("inventory") ? [{ href: "/inventory", label: d.inventory, icon: "inventory" as const }] : []),
  ];
  const name = business?.name || "ezbot";

  return (
    <LiveProvider>
      <TelegramShell />
      <header className="sticky top-0 z-20 border-b border-line bg-surface">
        <div className="mx-auto flex h-14 max-w-7xl items-center gap-8 px-4 sm:h-16 sm:px-6">
          <Link href="/" className="flex min-w-0 items-center gap-2.5">
            <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-[var(--radius-control)] bg-ink text-[15px] font-semibold text-surface">
              {name.trim().charAt(0).toUpperCase()}
            </span>
            <span className="truncate text-[15px] font-semibold tracking-tight">{name}</span>
          </Link>
          <NavLinks links={links} />
          <div className="ml-auto flex shrink-0 items-center gap-2">
            <LiveBadge labels={{ live: d.live, reconnecting: d.reconnecting }} />
            <form action={logout}>
              <button
                type="submit"
                aria-label={d.logout}
                className="press inline-flex size-10 items-center justify-center rounded-full text-ink-2 hover:bg-wash hover:text-ink sm:size-auto sm:gap-1.5 sm:px-3 sm:py-2 sm:text-[13px]"
              >
                <LogOut aria-hidden className="size-4" />
                <span className="hidden sm:inline">{d.logout}</span>
              </button>
            </form>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-3 pt-3 pb-[calc(80px+env(safe-area-inset-bottom))] sm:px-6 sm:pt-6 sm:pb-10">{children}</main>
      <TabBar links={links} />
    </LiveProvider>
  );
}
