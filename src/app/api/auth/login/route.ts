import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { securityEvent } from "@/lib/security-log";
import { AUTH_UNAVAILABLE, COOKIE, checkPassword, cookieOptions, logAuthFault, newToken } from "@/lib/session";
import { readSetting } from "@/lib/settings";
import { clearRateLimit, clientIp, hitRateLimitDb, isRateLimited, pruneRateLimits } from "@/lib/rate-limit";

const LIMIT = 8, WINDOW = 15 * 60 * 1000;
// one password guards the app: wrong guesses are also counted together, whatever address they come from
const ALL_KEY = "login:all", ALL_LIMIT = 100, ALL_WINDOW = 60 * 60 * 1000;
const TOO_MANY = "محاولات خاطئة كثيرة؛ يُرجى المحاولة مجددًا بعد ربع ساعة.";

/**
 * 8 attempts per 15 minutes per client address; a right password clears it. Each attempt is counted BEFORE the password is
 * checked, so many sent at once cannot slip past the limit together. 100 an hour from all addresses together, then
 * a quarter of an hour of refusals; the address of the last successful sign-in is exempt from that one, so an attacker
 * elsewhere cannot lock the owner out of the usual place.
 * Fail closed: if the stored password, the session version or the attempt-limit state cannot be read or
 * written, the answer is 503 — never a fallback to the bootstrap password or an uncounted attempt.
 */
export async function POST(req: Request) {
  const ip = clientIp(req);
  const key = `login:${ip}`;
  try {
    if (await isRateLimited(key)) return NextResponse.json({ error: TOO_MANY }, { status: 429 });
    const b = await req.json().catch(() => null) as { password?: unknown } | null;
    const mine = await hitRateLimitDb(key, LIMIT, WINDOW);
    const known = mine.allowed && (await readSetting("last_login"))?.split("|")[1] === ip && ip !== "direct" && ip !== "unknown";
    const rl = !mine.allowed || known ? mine : await hitRateLimitDb(ALL_KEY, ALL_LIMIT, ALL_WINDOW, WINDOW);
    if (!rl.allowed) {
      if (rl.justBlocked) await securityEvent("login_blocked", mine.allowed ? { ip, note: "من عدة عناوين" } : { ip });
      return NextResponse.json({ error: TOO_MANY }, { status: 429 });
    }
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
