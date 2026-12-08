"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { SESSION_COOKIE, SESSION_TTL_SECONDS, checkPassword, createSessionToken, isAuthConfigured } from "@/lib/auth.ts";

export type LoginState = { error: "wrong" | "not_configured" | null };

export async function login(_prev: LoginState, form: FormData): Promise<LoginState> {
  if (!isAuthConfigured()) return { error: "not_configured" };
  const password = String(form.get("password") ?? "");
  if (!(await checkPassword(password))) {
    // Freno simple contra fuerza bruta.
    await new Promise((r) => setTimeout(r, 600));
    return { error: "wrong" };
  }
  const jar = await cookies();
  jar.set(SESSION_COOKIE, await createSessionToken(), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  });
  redirect("/");
}

export async function logout() {
  const jar = await cookies();
  jar.delete(SESSION_COOKIE);
  redirect("/login");
}
