import { connection } from "next/server";
import { isAuthConfigured } from "@/lib/auth.ts";
import { loadLocale } from "@/lib/data.ts";
import { t } from "@/lib/i18n.ts";
import { LoginForm } from "./login-form.tsx";

export default async function LoginPage() {
  await connection();
  const d = t(await loadLocale().catch(() => "es" as const));
  return (
    <main className="grid min-h-dvh place-items-center px-4">
      <div className="w-full max-w-sm rounded-[var(--radius-card)] border border-line bg-surface p-6 sm:p-8">
        <span aria-hidden className="mb-5 grid size-10 place-items-center rounded-[var(--radius-panel)] bg-ink text-lg font-semibold text-surface">e</span>
        <h1 className="text-xl font-semibold tracking-tight">{d.title}</h1>
        <p className="mt-1 text-[15px] text-ink-2">ezbot</p>
        {isAuthConfigured() ? (
          <LoginForm labels={{ password: d.password, signIn: d.signIn, wrong: d.wrongPassword, notConfigured: d.notConfigured }} />
        ) : (
          <p className="mt-6 text-[15px] text-critical-text" role="alert">
            {d.notConfigured}
          </p>
        )}
      </div>
    </main>
  );
}
