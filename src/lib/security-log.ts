import { query } from "@/lib/db";

/**
 * Security events in audit_logs (entity 'security'): sign-ins that worked, failed or were blocked, sign-out, password
 * and Daftra key changes, backup downloads and exports. Only the kind of event, the client address and a fixed note are
 * kept — never a password, a token or a key. Writing the event must not break the request, so a failure is logged by
 * kind and swallowed. The table is append-only (migration 030); the owner reads it under «الدخول والأمان».
 */
export type SecurityAction = "login_ok" | "login_failed" | "login_blocked" | "logout" | "password_changed" | "password_change_failed" | "password_change_blocked"
  | "backup_download" | "export" | "daftra_key_changed";
/** Kinds worth the owner's attention when they pile up. */
export const SUSPICIOUS: readonly SecurityAction[] = ["login_failed", "login_blocked", "password_change_failed", "password_change_blocked"];

export async function securityEvent(action: SecurityAction, details: { ip?: string; note?: string } = {}): Promise<void> {
  if (SUSPICIOUS.includes(action)) console.warn(`[security] ${action} ip=${(details.ip || "-").replace(/[^\w.:-]/g, "").slice(0, 45)}`);
  try {
    await query("INSERT INTO audit_logs(actor_id, action, entity, entity_id, details) VALUES($1,$2,'security',NULL,$3)",
      [action === "login_failed" || action === "login_blocked" ? null : "owner", action, JSON.stringify({ ...details, ...(details.ip ? { ip: details.ip.slice(0, 45) } : {}) })]);
  } catch (e) {
    console.error(`[security-log] ${action}: ${(e as { code?: string })?.code || (e as Error)?.name || "error"}`);
  }
}

export type SecurityEvent = { at: string; kind: SecurityAction; ip: string; detail: string };
/** The latest events and how many suspicious ones happened in the last 24 hours. */
export async function recentSecurity(limit = 20): Promise<{ events: SecurityEvent[]; suspicious_24h: number }> {
  const [ev, n] = await Promise.all([
    query<SecurityEvent>(`SELECT created_at::text at, action kind, COALESCE(details->>'ip','') ip, COALESCE(details->>'note','') detail
      FROM audit_logs WHERE entity='security' ORDER BY created_at DESC, id DESC LIMIT $1`, [Math.min(100, Math.max(1, Math.trunc(limit) || 20))]),
    query<{ n: number }>("SELECT count(*)::int n FROM audit_logs WHERE entity='security' AND created_at > now() - interval '24 hours' AND action = ANY($1)", [SUSPICIOUS]),
  ]);
  return { events: ev.rows, suspicious_24h: n.rows[0]?.n ?? 0 };
}
