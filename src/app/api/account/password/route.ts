import { NextResponse } from "next/server";
import { AUTH_UNAVAILABLE, COOKIE, MAX_PASSWORD, changePassword, checkPassword, cookieOptions, getCurrentUser, logAuthFault, newToken } from "@/lib/session";
import { clearRateLimit, clientIp, hitRateLimitDb, isRateLimited } from "@/lib/rate-limit";
import { passwordProblem } from "@/lib/password-policy";
import { securityEvent } from "@/lib/security-log";

// One owner account, so the limit on wrong current passwords is per account, not per address.
const KEY = "pwchange:owner", LIMIT = 5, WINDOW = 15 * 60 * 1000;
const TOO_MANY = "محاولات خاطئة كثيرة لكلمة المرور الحالية؛ يُرجى المحاولة مجددًا بعد ربع ساعة.";

/**
 * Change the login password; other devices are signed out, this one stays in.
 * The hash and the version change together in one transaction, and this device's new session is issued only after
 * it commits. Any read or write fault answers 503 and leaves the old password and sessions as they were.
 */
export async function POST(req: Request) {
  if (!(await getCurrentUser())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const b = await req.json().catch(() => null) as { currentPassword?: unknown; newPassword?: unknown } | null;
  const cur = typeof b?.currentPassword === "string" ? b.currentPassword : "", nw = typeof b?.newPassword === "string" ? b.newPassword : "";
  const weak = passwordProblem(nw);
  if (weak) return NextResponse.json({ error: weak }, { status: 400 });
  if (nw.length > MAX_PASSWORD) return NextResponse.json({ error: "كلمة المرور الجديدة أطول من المسموح." }, { status: 400 });
  let version: string;
  try {
    if (await isRateLimited(KEY)) return NextResponse.json({ error: TOO_MANY }, { status: 429 });
    // counted before the check, so guesses sent at once cannot pass together
    const rl = await hitRateLimitDb(KEY, LIMIT, WINDOW);
    if (!rl.allowed) {
      if (rl.justBlocked) await securityEvent("password_change_blocked", { ip: clientIp(req) });
      return NextResponse.json({ error: TOO_MANY }, { status: 429 });
    }
    if (!(await checkPassword(cur))) {
      await securityEvent("password_change_failed", { ip: clientIp(req) });
      return NextResponse.json({ error: "كلمة المرور الحالية غير صحيحة." }, { status: 400 });
    }
    version = await changePassword(nw);
  } catch (e) {
    logAuthFault("password change", e);
    return NextResponse.json({ error: `${AUTH_UNAVAILABLE} لم تُغيَّر كلمة المرور.` }, { status: 503 });
  }
  await clearRateLimit(KEY).catch(e => logAuthFault("clear password attempts", e));
  await securityEvent("password_changed", { ip: clientIp(req) });
  const res = NextResponse.json({ ok: true });
  try { res.cookies.set(COOKIE, await newToken(version), cookieOptions()); }
  catch (e) { logAuthFault("session after password change", e); }   // the password is changed; this device signs in again
  return res;
}
