import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, SESSION_TTL_SECONDS, createSessionToken, isAuthConfigured } from "@/lib/auth.ts";
import { isAllowedTelegramUser, verifyInitData } from "@/lib/telegram.ts";

/**
 * Login de la Mini App: el dashboard abierto desde el botón "Panel" de Telegram entra sin contraseña.
 * Telegram firma el initData con el token del bot; si la firma es válida y el usuario está permitido,
 * se emite la misma cookie de sesión que el login normal.
 */
export async function POST(request: NextRequest) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token || !isAuthConfigured()) return NextResponse.json({ error: "not_configured" }, { status: 503 });
  const body = (await request.json().catch(() => null)) as { initData?: unknown } | null;
  const initData = typeof body?.initData === "string" ? body.initData : "";
  const user = initData ? verifyInitData(initData, token) : null;
  if (!user) {
    await new Promise((r) => setTimeout(r, 400));
    return NextResponse.json({ error: "invalid" }, { status: 401 });
  }
  if (!isAllowedTelegramUser(user.id)) return NextResponse.json({ error: "forbidden" }, { status: 403 });

  const response = NextResponse.json({ ok: true });
  const production = process.env.NODE_ENV === "production";
  // Telegram Web abre la Mini App en un iframe de otro sitio: la cookie tiene que poder viajar ahí (None + Partitioned).
  response.cookies.set(SESSION_COOKIE, await createSessionToken(), {
    httpOnly: true,
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
    ...(production ? { sameSite: "none", secure: true, partitioned: true } : { sameSite: "lax" }),
  });
  return response;
}
