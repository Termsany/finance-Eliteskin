import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { AUTH_UNAVAILABLE, COOKIE, checkPassword, cookieOptions, logAuthFault, newToken } from "@/lib/session";
import { clearRateLimit, clientIp, hitRateLimitDb, isRateLimited } from "@/lib/rate-limit";

const LIMIT = 8, WINDOW = 15 * 60 * 1000;
const TOO_MANY = "محاولات خاطئة كثيرة؛ يُرجى المحاولة مجددًا بعد ربع ساعة.";

/**
 * Only wrong passwords count toward the limit (8 per 15 minutes per client address); a right one clears it.
 * Fail closed: if the stored password, the session version or the attempt-limit state cannot be read or
 * written, the answer is 503 — never a fallback to the bootstrap password or an uncounted attempt.
 */
export async function POST(req: Request) {
  const ip = clientIp(req);
  const key = `login:${ip}`;
  try {
    if (await isRateLimited(key)) return NextResponse.json({ error: TOO_MANY }, { status: 429 });
    const b = await req.json().catch(() => null) as { password?: unknown } | null;
    if (!(await checkPassword(typeof b?.password === "string" ? b.password : ""))) {
      const rl = await hitRateLimitDb(key, LIMIT, WINDOW);
      return NextResponse.json({ error: rl.allowed ? "كلمة المرور غير صحيحة." : TOO_MANY }, { status: rl.allowed ? 401 : 429 });
    }
    const token = await newToken();
    await clearRateLimit(key).catch(e => logAuthFault("clear login attempts", e));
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
