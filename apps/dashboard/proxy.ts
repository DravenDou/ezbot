import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, verifySessionToken } from "./lib/auth.ts";

/** Todo el dashboard (páginas y SSE) exige la cookie de sesión. */
export async function proxy(request: NextRequest) {
  if (await verifySessionToken(request.cookies.get(SESSION_COOKIE)?.value)) return NextResponse.next();
  if (request.nextUrl.pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  return NextResponse.redirect(new URL("/login", request.url));
}

export const config = {
  // /tg y /api/tg-auth son la entrada de la Mini App de Telegram (login por initData).
  matcher: ["/((?!login|tg|api/tg-auth|_next/static|_next/image|favicon.ico|icon.svg).*)"],
};
