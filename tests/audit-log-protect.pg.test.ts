import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDb, hasPg } from "./helpers/pg";

// The audit log is append-only at the database (migration 030). Real PostgreSQL, a throwaway database, synthetic rows.
describe.skipIf(!hasPg)("audit_logs is append-only", () => {
  let c: pg.Client;
  beforeAll(async () => { c = new pg.Client({ connectionString: await freshDb("audit_protect") }); await c.connect(); }, 120_000);
  afterAll(async () => { await c?.end(); });

  it("accepts new rows and refuses update, delete and truncate", async () => {
    await c.query("INSERT INTO audit_logs(actor_id, action, entity) VALUES('owner','login_ok','security')");
    await expect(c.query("UPDATE audit_logs SET action='x'")).rejects.toThrow(/append-only/);
    await expect(c.query("DELETE FROM audit_logs")).rejects.toThrow(/append-only/);
    await expect(c.query("TRUNCATE audit_logs")).rejects.toThrow(/append-only/);
    expect((await c.query("SELECT count(*)::int n FROM audit_logs")).rows[0].n).toBe(1);
  });
  it("lets an operator prune inside a transaction that says so", async () => {
    await c.query("BEGIN"); await c.query("SET LOCAL app.audit_maintenance = 'on'"); await c.query("DELETE FROM audit_logs"); await c.query("COMMIT");
    expect((await c.query("SELECT count(*)::int n FROM audit_logs")).rows[0].n).toBe(0);
  });
});
