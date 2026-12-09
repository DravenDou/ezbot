"use client";

import { Boxes, LayoutDashboard, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { haptic } from "./telegram-shell.tsx";

type NavLink = { href: string; label: string; icon: "overview" | "inventory" };

const ICONS: Record<NavLink["icon"], LucideIcon> = { overview: LayoutDashboard, inventory: Boxes };

function isActive(pathname: string, href: string) {
  return href === "/" ? pathname === "/" : pathname.startsWith(href);
}

/** Navegación de escritorio: en la barra de arriba, con una línea bajo la página actual. */
export function NavLinks({ links }: { links: NavLink[] }) {
  const pathname = usePathname();
  return (
    <nav className="hidden h-full items-stretch gap-6 text-[15px] sm:flex">
      {links.map((link) => {
        const active = isActive(pathname, link.href);
        return (
          <Link
            key={link.href}
            href={link.href}
            aria-current={active ? "page" : undefined}
            className={`relative inline-flex items-center font-medium transition-colors duration-150 ${active ? "text-ink" : "text-ink-2 hover:text-ink"}`}
          >
            {link.label}
            {active ? <span aria-hidden className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-ink" /> : null}
          </Link>
        );
      })}
    </nav>
  );
}

/** En el teléfono (y dentro de Telegram) las páginas van en una barra fija abajo, al alcance del pulgar. */
export function TabBar({ links }: { links: NavLink[] }) {
  const pathname = usePathname();
  if (links.length < 2) return null;
  return (
    <nav className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] sm:hidden">
      <div className="mx-auto flex max-w-md">
        {links.map((link) => {
          const active = isActive(pathname, link.href);
          const Icon = ICONS[link.icon];
          return (
            <Link
              key={link.href}
              href={link.href}
              onClick={() => !active && haptic()}
              aria-current={active ? "page" : undefined}
              className={`press flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-[12px] font-medium ${active ? "text-ink" : "text-ink-2"}`}
            >
              <Icon aria-hidden className="size-[22px]" strokeWidth={active ? 2.25 : 1.75} />
              {link.label}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
