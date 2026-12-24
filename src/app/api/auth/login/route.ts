import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { AUTH_UNAVAILABLE, COOKIE, checkPassword, cookieOptions, logAuthFault, newToken } from "@/lib/session";
import { clearRateLimit, clientIp, hitRateLimitDb, isRateLimited, pruneRateLimits } from "@/lib/rate-limit";
import { securityEvent } from "@/lib/security-log";

const LIMIT = 8, WINDOW = 15 * 60 * 1000;
const TOO_MANY = "محاولات خاطئة كثيرة؛ يُرجى المحاولة مجددًا بعد ربع ساعة.";

/**
 * Every attempt is counted BEFORE the password is tested (row-locked, so a burst of parallel guesses cannot slip past
 * the limit of 8 per 15 minutes per client address); a right password clears the count, so only wrong ones add up.
 * Fail closed: if the stored password, the session version or the attempt-limit state cannot be read or
 * written, the answer is 503 — never a fallback to the bootstrap password or an uncounted attempt.
 */
export async function POST(req: Request) {
  const ip = clientIp(req);
  const key = `login:${ip}`;
  try {
    if (await isRateLimited(key)) return NextResponse.json({ error: TOO_MANY }, { status: 429 });
    const b = await req.json().catch(() => null) as { password?: unknown } | null;
    const rl = await hitRateLimitDb(key, LIMIT, WINDOW);
    if (!rl.allowed) { await securityEvent("login_blocked", { ip }); return NextResponse.json({ error: TOO_MANY }, { status: 429 }); }
    if (!(await checkPassword(typeof b?.password === "string" ? b.password : ""))) {
      await securityEvent("login_failed", { ip });
      return NextResponse.json({ error: "كلمة المرور غير صحيحة." }, { status: 401 });
    }
    const token = await newToken();
    await clearRateLimit(key).catch(e => logAuthFault("clear login attempts", e));
    await pruneRateLimits().catch(e => logAuthFault("prune login attempts", e));
    await securityEvent("login_ok", { ip });
    // remember the last successful login (shown in settings as a simple security signal)
    await query("INSERT INTO app_settings(key, value, updated_at) VALUES('last_login', $1, now()) ON CONFLICT(key) DO UPDATE SET value=$1, updated_at=now()", [`${new Date().toISOString()}|${ip}`]).catch(() => {});
    const res = NextResponse.json({ ok: true });
    res.cookies.set(COOKIE, token, cookieOptions());
    return res;
  } catch (e) {
    logAuthFault("login", e);
    return NextResponse.json({ error: AUTH_UNAVAILABLE }, { status: 503, headers: { "retry-after": "30" } });
  }
}
