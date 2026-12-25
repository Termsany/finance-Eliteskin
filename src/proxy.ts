import { NextResponse, type NextRequest } from "next/server";
import { API_CSP, bodyLimit, pageCsp } from "@/lib/security-headers";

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

/** Lets the request through with its Content-Security-Policy; Next.js reads the nonce from the request's copy and puts it on its own scripts. */
function pass(req: NextRequest, p: string) {
  if (p.startsWith("/api/")) {
    const res = NextResponse.next();
    res.headers.set("content-security-policy", API_CSP); res.headers.set("cache-control", "no-store");
    return res;
  }
  const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));
  const csp = pageCsp(nonce, process.env.NODE_ENV !== "production");
  const h = new Headers(req.headers); h.set("x-nonce", nonce); h.set("content-security-policy", csp);
  const res = NextResponse.next({ request: { headers: h } });
  res.headers.set("content-security-policy", csp);
  return res;
}

export function proxy(req: NextRequest) {
  const p = req.nextUrl.pathname;
  if (p.startsWith("/api/") && MUTATING.has(req.method) && !sameOrigin(req))
    return NextResponse.json({ error: "مصدر الطلب غير معتمد." }, { status: 403 });
  // the sign-in body must say its size (a browser always does; nginx sends it too), so an endless one is never read
  if (MUTATING.has(req.method) && p === "/api/auth/login" && !req.headers.has("content-length"))
    return NextResponse.json({ error: "طلب غير صحيح." }, { status: 411 });
  if (MUTATING.has(req.method) && Number(req.headers.get("content-length") || 0) > bodyLimit(p))
    return NextResponse.json({ error: "حجم الطلب أكبر من المسموح." }, { status: 413 });
  const open = OPEN_EXACT.has(p) || OPEN_PREFIX.some(x => p.startsWith(x));
  if (open || req.cookies.get("ef_session")?.value) return pass(req, p);
  if (p.startsWith("/api/")) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  return NextResponse.redirect(new URL("/login", req.url));
}
export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };
