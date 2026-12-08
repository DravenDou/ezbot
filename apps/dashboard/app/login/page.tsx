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
      <div className="w-full max-w-sm rounded-xl border border-line bg-surface p-6">
        <h1 className="text-lg font-semibold">{d.title}</h1>
        <p className="mt-1 text-sm text-ink-2">ezbot</p>
        {isAuthConfigured() ? (
          <LoginForm labels={{ password: d.password, signIn: d.signIn, wrong: d.wrongPassword, notConfigured: d.notConfigured }} />
        ) : (
          <p className="mt-6 text-sm text-critical" role="alert">
            {d.notConfigured}
          </p>
        )}
      </div>
    </main>
  );
}
