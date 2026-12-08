"use client";

import { useActionState } from "react";
import { login, type LoginState } from "./actions.ts";

export function LoginForm({ labels }: { labels: { password: string; signIn: string; wrong: string; notConfigured: string } }) {
  const [state, action, pending] = useActionState<LoginState, FormData>(login, { error: null });
  return (
    <form action={action} className="mt-6 space-y-3">
      <label className="block text-sm">
        <span className="text-ink-2">{labels.password}</span>
        <input
          name="password"
          type="password"
          autoComplete="current-password"
          required
          autoFocus
          className="mt-1 block w-full rounded-md border border-line bg-plane px-3 py-2 outline-none focus:border-series-1"
        />
      </label>
      {state.error ? (
        <p className="text-sm text-critical" role="alert">
          {state.error === "wrong" ? labels.wrong : labels.notConfigured}
        </p>
      ) : null}
      <button
        type="submit"
        disabled={pending}
        className="w-full rounded-md bg-ink px-3 py-2 text-sm font-medium text-surface hover:opacity-90 disabled:opacity-60"
      >
        {labels.signIn}
      </button>
    </form>
  );
}
