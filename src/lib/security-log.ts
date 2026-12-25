import { query } from "@/lib/db";

/** Events the owner sees under «الدخول والأمان». Never a password, key or token — only what happened, when and from where. */
export type SecurityKind = "login_ok" | "login_failed" | "login_blocked" | "logout" | "password_changed" | "password_change_failed" | "password_change_blocked"
  | "daftra_key_changed" | "backup_downloaded";
/** Kinds worth the owner's attention when they pile up. */
export const SUSPICIOUS: readonly SecurityKind[] = ["login_failed", "login_blocked", "password_change_failed", "password_change_blocked"];

/** Records one event in the database (kept one year) and the server log. Best effort: a failure here never stops the request it describes. */
export async function logSecurity(kind: SecurityKind, ip = "", detail = ""): Promise<void> {
  const clean = (s: string, n: number) => s.replace(/[^\x20-\x7e\u0600-\u06ff]/g, " ").slice(0, n);
  console.warn(`[security] ${kind} ip=${clean(ip, 45) || "-"}${detail ? ` ${clean(detail, 200)}` : ""}`);
  try {
    await query("INSERT INTO security_events(kind, ip, detail) VALUES($1,$2,$3)", [kind, clean(ip, 45), clean(detail, 200)]);
    await query("DELETE FROM security_events WHERE at < now() - interval '1 year'"); // the log keeps one year
  }
  catch (e) { console.error("[security] event not stored:", (e as { code?: string }).code || (e as Error).name); }
}

export type SecurityEvent = { at: string; kind: SecurityKind; ip: string; detail: string };
/** The latest events and how many suspicious ones happened in the last 24 hours. */
export async function recentSecurity(limit = 20): Promise<{ events: SecurityEvent[]; suspicious_24h: number }> {
  const [ev, n] = await Promise.all([
    query<SecurityEvent>("SELECT at::text, kind, ip, detail FROM security_events ORDER BY at DESC, id DESC LIMIT $1", [Math.min(100, Math.max(1, Math.trunc(limit) || 20))]),
    query<{ n: number }>("SELECT count(*)::int n FROM security_events WHERE at > now() - interval '24 hours' AND kind = ANY($1)", [SUSPICIOUS]),
  ]);
  return { events: ev.rows, suspicious_24h: n.rows[0]?.n ?? 0 };
}
