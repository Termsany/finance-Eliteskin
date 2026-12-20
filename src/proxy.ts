import { NextResponse, type NextRequest } from "next/server";

/**
 * Open without a session: only the login page, the sign-in and sign-out endpoints, the health check and the public
 * images (logo, icons). Everything else needs the session cookie; the pages and routes verify its signature themselves.
 * This app serves no /api/shared/ routes (it only reads those from «الميدان»), so that prefix is not open here.
 */
const OPEN_EXACT = new Set(["/login", "/api/auth/login", "/api/auth/logout", "/api/health"]);
const OPEN_PREFIX = ["/brand/", "/icons/"];
const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/** Origins allowed to send changes: the app's own host, plus any listed in APP_ORIGIN (comma-separated, optional). */
function sameOrigin(req: NextRequest): boolean {
  const origin = req.headers.get("origin");
  if (!origin) {
    // browsers always send Origin on these methods; without it, refuse only what the browser marks as cross-site
    const site = req.headers.get("sec-fetch-site");
    return !site || site === "same-origin" || site === "none";
  }
  if (origin === "null") return false;
  let host: string;
  try { host = new URL(origin).host; } catch { return false; }
  const own = req.headers.get("host") || req.nextUrl.host;
  if (host === own) return true;
  const extra = (process.env.APP_ORIGIN || "").split(",").map(s => s.trim()).filter(Boolean);
  return extra.some(o => { try { return new URL(o).host === host; } catch { return false; } });
}

export function proxy(req: NextRequest) {
  const p = req.nextUrl.pathname;
  if (p.startsWith("/api/") && MUTATING.has(req.method) && !sameOrigin(req))
    return NextResponse.json({ error: "مصدر الطلب غير معتمد." }, { status: 403 });
  const open = OPEN_EXACT.has(p) || OPEN_PREFIX.some(x => p.startsWith(x));
  if (open || req.cookies.get("ef_session")?.value) return NextResponse.next();
  if (p.startsWith("/api/")) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  return NextResponse.redirect(new URL("/login", req.url));
}
export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };
