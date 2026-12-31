import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { COOKIE, cookieOptions, logAuthFault, revokeSessions, verifyToken } from "@/lib/session";
import { securityEvent } from "@/lib/security-log";
import { clientIp } from "@/lib/rate-limit";

/**
 * Sign out. A valid session is revoked on the server too (every copy of the cookie stops working), not just cleared
 * in this browser. A request without a valid session only clears the cookie, so nobody else can sign the owner out.
 */
export async function POST(req: Request) {
  try {
    if (await verifyToken((await cookies()).get(COOKIE)?.value)) { await revokeSessions(); await securityEvent("logout", { ip: clientIp(req) }); }
  } catch (e) { logAuthFault("logout", e); }
  const res = NextResponse.redirect(new URL("/login", req.url), 303);
  res.cookies.set(COOKIE, "", { ...cookieOptions(), maxAge: 0 });
  return res;
}
