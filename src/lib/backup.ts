import type { PoolClient } from "pg";
import pg from "pg";
import { pool } from "@/lib/db";

/**
 * Backup of everything this app owns (not the Daftra mirror, which re-syncs). Two kinds:
 *  - "full": the nightly copy on the server's disk. Every table below plus every app_settings row, including the
 *    password hash and the encrypted keys, so it can restore the app as it was (scripts/restore-backup.mjs).
 *  - "download": the copy the owner downloads from the settings page. The same tables, but only the allow-listed
 *    settings below: no password hash or version, no keys or tokens, no session or login data.
 * Everything is read in ONE read-only REPEATABLE READ transaction on one connection, so the tables agree with each other,
 * and any table that cannot be read fails the whole backup (a missing table is never written as an empty one).
 */
/** Every table the owner fills by hand. Daftra's mirror and the copies from «الميدان» re-sync, so they are left out. */
export const APP_TABLES = [
  "fin_settings", "fin_account_overrides", "fin_account_categories", "fin_audit_reviews", "ledger_map", "closed_months",
  "app_expenses", "fixed_assets", "staff_eosb", "payroll_months", "payroll_slips", "payroll_lines",
  "offset_prices", "offset_orders", "offset_order_items",
  "reps", "promo_expenses", "sample_records", "sample_outside", "sample_product_map",
  "product_budget_pct", "product_budgets",
  "clinic_deals", "clinic_deal_items",
] as const;

/** Settings the browser download may carry: the owner's own configuration and records. Anything else stays out. */
export const DOWNLOAD_SETTINGS = [
  "fx_rates", "cash_forecast", "products_start", "supply", "commission", "commission_rates", "prepaid_spread",
  "opex_budget", "opex_budget_plan", "status_plan", "profit_goal", "goal_lift", "supplier_confirm", "what_if", "partners_notes",
  "collection_promises", "company_profile", "today_hidden", "shelf_months", "briefing_hour",
  "daftra_subdomain", "daftra_domain", "custody_from", "legacy_imported",
] as const;
/** Settings that never leave the server in a download: credentials, session data, tokens, login traces, and state that re-syncs. */
export const PRIVATE_SETTINGS = [
  "password_hash", "password_version", "daftra_key", "ai_api_key", "briefing_webhook", "last_login",
  "briefing_last_sent", "deals_alert_last", "sync_diag", "party_diag", "journal_diag", "crm_custody", "field_samples_sync", "field_samples_status", "field_custody_status", "field_targets_status",
] as const;

export type BackupKind = "full" | "download";
export type Backup = {
  app: "elite-finance"; version: 3; kind: BackupKind; taken_at: string;
  /** Rows per table, written next to the rows so a copy can be checked after it is written and before it is restored. */
  counts: Record<string, number>;
  tables: Record<string, unknown[]>;
};

// date, timestamp and timestamptz keep PostgreSQL's own text: turned into JS Dates they would shift by the server's zone
// (2026-01-05 in Riyadh becomes "2026-01-04T21:00:00Z") and a restore would put back the wrong day.
const RAW_OIDS = new Set([1082, 1114, 1184]);
const types = {
  getTypeParser: ((oid: number, format?: "text" | "binary") =>
    RAW_OIDS.has(oid) ? (v: string) => v : pg.types.getTypeParser(oid, format as "text")) as typeof pg.types.getTypeParser,
};

export async function buildBackup(kind: BackupKind, connect: () => Promise<PoolClient> = () => pool.connect()): Promise<Backup> {
  if (kind !== "full" && kind !== "download") throw new Error(`unknown backup kind: ${String(kind)}`);
  const c = await connect();
  let failed = false;
  try {
    await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const tables: Record<string, unknown[]> = {};
    for (const t of APP_TABLES) {
      try { tables[t] = (await c.query({ text: `SELECT * FROM ${t}`, types })).rows; }
      catch (e) { throw new Error(`backup: could not read table ${t}: ${(e as Error).message}`); }
    }
    let settings: Array<{ key: string; value: string }>;
    try { settings = (await c.query<{ key: string; value: string }>({ text: "SELECT key, value FROM app_settings ORDER BY key", types })).rows; }
    catch (e) { throw new Error(`backup: could not read app_settings: ${(e as Error).message}`); }
    await c.query("COMMIT");
    const allowed = new Set<string>(DOWNLOAD_SETTINGS);
    tables.app_settings = kind === "full" ? settings : settings.filter(r => allowed.has(r.key));
    const counts = Object.fromEntries(Object.entries(tables).map(([t, rows]) => [t, rows.length]));
    return { app: "elite-finance", version: 3, kind, taken_at: new Date().toISOString(), counts, tables };
  } catch (e) {
    failed = true;
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    // a connection whose transaction broke is not handed back to the pool
    c.release(failed ? true : undefined);
  }
}

/** Checks a parsed backup's shape and that each table holds the number of rows its `counts` says. Returns a reason or null. */
export function checkBackup(b: unknown): string | null {
  if (!b || typeof b !== "object") return "not an object";
  const x = b as Partial<Backup>;
  if (x.app !== "elite-finance") return "not an «المالية» backup";
  if (x.kind !== "full" && x.kind !== "download") return "unknown kind";
  if (!x.tables || typeof x.tables !== "object" || !x.counts || typeof x.counts !== "object") return "missing tables or counts";
  for (const t of [...APP_TABLES, "app_settings"]) {
    const rows = x.tables[t];
    if (!Array.isArray(rows)) return `table ${t} missing`;
    if (x.counts[t] !== rows.length) return `table ${t}: ${rows.length} rows, expected ${x.counts[t]}`;
  }
  return null;
}
