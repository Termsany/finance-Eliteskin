import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { APP_TABLES } from "@/lib/backup";

// Tables that are not the owner's own data: Daftra's mirror, the copies from «الميدان» (both re-sync), logs and settings
// (app_settings is backed up on its own), and old tables nothing reads any more.
const NOT_BACKED_UP = /^(daftra_|field_)|^(app_settings|login_attempts|audit_logs|schema_migrations|collection_followups|cash_balance_log|rep_budgets|ai_settings)$/;

describe("backup", () => {
  it("covers every table the owner fills by hand", () => {
    const tables = readdirSync("migrations").filter(f => f.endsWith(".sql"))
      .flatMap(f => [...readFileSync(`migrations/${f}`, "utf8").matchAll(/CREATE TABLE IF NOT EXISTS (\w+)/g)].map(m => m[1]));
    const own = [...new Set(tables)].filter(t => !NOT_BACKED_UP.test(t)).sort();
    expect([...APP_TABLES].sort()).toEqual(own);
  });
});
