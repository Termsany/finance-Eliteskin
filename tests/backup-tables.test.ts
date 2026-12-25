import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { APP_TABLES } from "@/lib/backup";

// Tables that are not the owner's own data: Daftra's mirror, the copies from «الميدان» (both re-sync), logs and settings
// (app_settings is backed up on its own), and old tables nothing reads any more.
const NOT_BACKED_UP = /^(daftra_|field_)|^(app_settings|login_attempts|security_events|revoked_sessions|audit_logs|schema_migrations|collection_followups|cash_balance_log|rep_budgets|ai_settings)$/;

describe("backup", () => {
  it("covers every table the owner fills by hand", () => {
    const tables = readdirSync("migrations").filter(f => f.endsWith(".sql"))
      .flatMap(f => [...readFileSync(`migrations/${f}`, "utf8").matchAll(/CREATE TABLE IF NOT EXISTS (\w+)/g)].map(m => m[1]));
    const own = [...new Set(tables)].filter(t => !NOT_BACKED_UP.test(t)).sort();
    expect([...APP_TABLES].sort()).toEqual(own);
  });
});

describe("download backup settings", () => {
  it("every settings key the app uses is classified as downloadable or private (new keys need a decision)", async () => {
    const { DOWNLOAD_SETTINGS, PRIVATE_SETTINGS } = await import("@/lib/backup");
    const files = (function walk(d: string): string[] { return readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(`${d}/${e.name}`) : /\.tsx?$/.test(e.name) ? [`${d}/${e.name}`] : []); })("src");
    const src = files.map(f => readFileSync(f, "utf8")).join("\n") + readFileSync("scripts/import-legacy.mjs", "utf8") + readdirSync("migrations").map(f => readFileSync(`migrations/${f}`, "utf8")).join("\n");
    const keys = new Set<string>();
    for (const m of src.matchAll(/(?:get|set)(?:Setting|Secret)\("([a-z_]+)"/g)) keys.add(m[1]);
    for (const m of src.matchAll(/\b(?:KEY|NOTES|GOALS|LIFT|COMM_KEY|RATES_KEY|PROMISES_KEY)\s*=\s*"([a-z_]+)"/g)) keys.add(m[1]);
    for (const m of src.matchAll(/key\s*=\s*'([a-z_]+)'/g)) keys.add(m[1]);
    for (const m of src.matchAll(/app_settings\s*\(key, value\)\s*VALUES\s*\('([a-z_]+)'/g)) keys.add(m[1]);
    const known = new Set<string>([...DOWNLOAD_SETTINGS, ...PRIVATE_SETTINGS]);
    expect([...keys].filter(k => !known.has(k)).sort()).toEqual([]);
    expect(DOWNLOAD_SETTINGS.filter(k => (PRIVATE_SETTINGS as readonly string[]).includes(k))).toEqual([]);
    for (const k of ["password_hash", "password_version", "daftra_key", "ai_api_key", "briefing_webhook", "last_login"]) expect(PRIVATE_SETTINGS).toContain(k);
  });
});
