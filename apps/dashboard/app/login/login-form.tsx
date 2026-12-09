"use client";

import { useActionState } from "react";
import { login, type LoginState } from "./actions.ts";

export function LoginForm({ labels }: { labels: { password: string; signIn: string; wrong: string; notConfigured: string } }) {
  const [state, action, pending] = useActionState<LoginState, FormData>(login, { error: null });
  return (
    <form action={action} className="mt-6 space-y-3">
      <label className="block">
        <span className="text-[13px] font-medium text-ink-2">{labels.password}</span>
        <input
          name="password"
          type="password"
          autoComplete="current-password"
          required
          autoFocus
          className="mt-1.5 block h-12 w-full rounded-[var(--radius-panel)] border border-line bg-plane px-4 text-base outline-none transition-[border-color,box-shadow] duration-150 focus:border-accent focus:shadow-[0_0_0_3px_color-mix(in_oklab,var(--accent)_20%,transparent)]"
        />
      </label>
      {state.error ? (
        <p className="text-[15px] text-critical-text" role="alert">
          {state.error === "wrong" ? labels.wrong : labels.notConfigured}
        </p>
      ) : null}
      <button
        type="submit"
        disabled={pending}
        className="press h-12 w-full rounded-full bg-ink px-4 text-[15px] font-medium text-surface hover:opacity-90 disabled:opacity-60"
      >
        {labels.signIn}
      </button>
    </form>
  );
}
