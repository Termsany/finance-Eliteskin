// Persistent, cross-instance rate limiting backed by the login_attempts table
// (counter sliding window + temporary block). Survives container restarts and
// is shared across all app instances — unlike a per-process in-memory map.
import { pool, query } from "./db";

/** `justBlocked` is true only for the hit that starts a block, so it is reported once. */
export type RlResult = { allowed: boolean; retryAfterMs: number; justBlocked?: boolean };

type Row = { attempts: number; window_started_at: Date; blocked_until: Date | null; now: Date };

/**
 * Registers one hit against `key`. Within `windowMs` the counter accumulates;
 * once it exceeds `limit` the key is blocked for `blockMs` (defaults to the
 * window). Row-locked in a transaction so concurrent requests can't race past
 * the limit. Returns whether the hit is allowed and, if not, how long to wait.
 */
export async function hitRateLimitDb(
  key: string,
  limit: number,
  windowMs: number,
  blockMs = windowMs,
): Promise<RlResult> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      "INSERT INTO login_attempts(key, attempts, window_started_at) VALUES($1,0,now()) ON CONFLICT (key) DO NOTHING",
      [key],
    );
    const { rows } = await client.query<Row>(
      "SELECT attempts, window_started_at, blocked_until, now() AS now FROM login_attempts WHERE key=$1 FOR UPDATE",
      [key],
    );
    const r = rows[0];
    const now = r.now.getTime();

    if (r.blocked_until && r.blocked_until.getTime() > now) {
      await client.query("COMMIT");
      return { allowed: false, retryAfterMs: r.blocked_until.getTime() - now };
    }
    if (r.window_started_at.getTime() + windowMs <= now) {
      await client.query(
        "UPDATE login_attempts SET attempts=1, window_started_at=now(), blocked_until=NULL WHERE key=$1",
        [key],
      );
      await client.query("COMMIT");
      return { allowed: true, retryAfterMs: 0 };
    }

    const attempts = r.attempts + 1;
    if (attempts > limit) {
      await client.query(
        "UPDATE login_attempts SET attempts=$2, blocked_until=now() + ($3 * interval '1 millisecond') WHERE key=$1",
        [key, attempts, blockMs],
      );
      await client.query("COMMIT");
      return { allowed: false, retryAfterMs: blockMs, justBlocked: true };
    }
    await client.query("UPDATE login_attempts SET attempts=$2 WHERE key=$1", [key, attempts]);
    await client.query("COMMIT");
    return { allowed: true, retryAfterMs: 0 };
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

/** Whether `key` is blocked right now. Throws when the state cannot be read — callers must fail closed. */
export async function isRateLimited(key: string): Promise<boolean> {
  const r = await query<{ b: boolean }>("SELECT blocked_until > now() AS b FROM login_attempts WHERE key=$1", [key]);
  return !!r.rows[0]?.b;
}
/** Forgets the attempts of `key` (after a right password). */
export async function clearRateLimit(key: string) {
  await query("DELETE FROM login_attempts WHERE key=$1", [key]);
}

/** Drops attempt rows that are neither blocked nor recent, so the table does not grow with every address that ever tried. */
export async function pruneRateLimits() {
  await query("DELETE FROM login_attempts WHERE window_started_at < now() - interval '2 days' AND (blocked_until IS NULL OR blocked_until < now())");
}

/**
 * The client address used for attempt limits. X-Forwarded-For is sent by the client and can say anything, so it is
 * trusted only when TRUSTED_PROXY_HOPS says how many proxies of ours stand in front of the app (1 for the VPS: nginx →
 * the container on 127.0.0.1:3200). Each trusted proxy appends the address it saw, so the client is the entry that many
 * places from the right. Unset: every request shares one "direct" bucket (safe, but one attacker can delay the owner).
 */
export function clientIp(req: Request): string {
  const hops = Number(process.env.TRUSTED_PROXY_HOPS || 0);
  if (!Number.isInteger(hops) || hops <= 0) return "direct";
  const list = (req.headers.get("x-forwarded-for") || "").split(",").map(s => s.trim()).filter(Boolean);
  const ip = list[list.length - hops];
  return ip && /^[0-9A-Fa-f:.]{2,45}$/.test(ip) ? ip : "unknown";
}
