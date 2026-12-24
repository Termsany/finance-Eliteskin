import { query } from "@/lib/db";

/**
 * Security events in audit_logs (entity 'security'): sign-ins that worked, failed or were blocked, sign-out, password
 * changes, backup downloads and exports. Only the kind of event and the client address are kept — never a password,
 * a token or a key. Writing the event must not break the request, so a failure is logged by kind and swallowed.
 */
export type SecurityAction = "login_ok" | "login_failed" | "login_blocked" | "logout" | "password_changed" | "password_change_failed"
  | "backup_download" | "export" | "settings_change";

export async function securityEvent(action: SecurityAction, details: Record<string, string | number | boolean> = {}): Promise<void> {
  try {
    await query("INSERT INTO audit_logs(actor_id, action, entity, entity_id, details) VALUES($1,$2,'security',NULL,$3)",
      [action === "login_failed" || action === "login_blocked" ? null : "owner", action, JSON.stringify(details)]);
  } catch (e) {
    console.error(`[security-log] ${action}: ${(e as { code?: string })?.code || (e as Error)?.name || "error"}`);
  }
}
