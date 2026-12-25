import { NextResponse, type NextRequest } from "next/server";
import { COOKIE, cookieOptions, logAuthFault, revokeToken, verifyToken } from "@/lib/session";
import { clientIp } from "@/lib/rate-limit";
import { logSecurity } from "@/lib/security-log";

/** Signs this device out: the cookie is cleared here and the session itself is ended on the server. */
export async function POST(req: NextRequest) {
  const token = req.cookies.get(COOKIE)?.value;
  try { if (await verifyToken(token)) { await revokeToken(token); await logSecurity("logout", clientIp(req)); } }
  catch (e) { logAuthFault("logout", e); }
  // a relative address: behind the proxy req.url carries the container's own host
  const res = new NextResponse(null, { status: 303, headers: { location: "/login" } });
  res.cookies.set(COOKIE, "", { ...cookieOptions(), maxAge: 0 });
  return res;
}
