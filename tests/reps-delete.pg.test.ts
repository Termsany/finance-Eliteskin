// Deleting a rep against a real (test) PostgreSQL with synthetic data. Skipped without TEST_PG_ADMIN_URL.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { freshDb, hasPg } from "./helpers/pg";

vi.mock("@/lib/session", async (orig) => ({ ...(await orig<typeof import("@/lib/session")>()), getCurrentUser: async () => ({ id: 1 }) }));
type Route = typeof import("@/app/api/admin/reps/[id]/route");

describe.skipIf(!hasPg)("deleting a rep (PostgreSQL)", () => {
  let R: Route, pool: pg.Pool;
  const del = (id: number | string) => R.DELETE(new Request("http://test.invalid/x", { method: "DELETE" }), { params: Promise.resolve({ id: String(id) }) });
  const count = async (sql: string, p: unknown[] = []) => Number((await pool.query<{ n: string }>(`SELECT count(*)::text n FROM ${sql}`, p)).rows[0].n);

  beforeAll(async () => {
    const url = await freshDb("reps");
    process.env.DATABASE_URL = url;
    R = await import("@/app/api/admin/reps/[id]/route");
    pool = new pg.Pool({ connectionString: url, max: 2 });
    await pool.query(`INSERT INTO reps(id, name) VALUES (1,'مندوب له عينات'),(2,'مندوب له مصروف ترويج'),(3,'مندوب بلا سجل'),(4,'مندوب له ميزانية فقط')`);
    await pool.query(`INSERT INTO sample_records(rep_id, month, total_units, total_cost) VALUES (1,'2026-01',5,50)`);
    await pool.query(`INSERT INTO promo_expenses(rep_id, month, expense_date, promo_type, amount) VALUES (2,'2026-01','2026-01-10','lunch',120)`);
    await pool.query(`INSERT INTO rep_budgets(rep_id, month, sample_pct, promo_pct) VALUES (1,'2026-01',2,5),(4,'2026-01',2,5)`);
  }, 60_000);
  afterAll(async () => { await pool?.end(); const { pool: p } = await import("@/lib/db"); await p.end(); });

  it("refuses with 409 and a clear message when the rep has recorded samples, and keeps every row", async () => {
    const r = await del(1);
    expect(r.status).toBe(409);
    const j = await r.json() as { error: string };
    expect(j.error).toMatch(/عينات/); expect(j.error).toMatch(/تعطيله/);
    expect(await count("reps WHERE id=1")).toBe(1);
    expect(await count("sample_records WHERE rep_id=1")).toBe(1);
    expect(await count("rep_budgets WHERE rep_id=1")).toBe(1);
  });
  it("refuses with 409 when the rep has recorded promotion expenses", async () => {
    const r = await del(2);
    expect(r.status).toBe(409);
    expect(await count("reps WHERE id=2")).toBe(1);
    expect(await count("promo_expenses WHERE rep_id=2")).toBe(1);
  });
  it("refuses with 409 when the rep only has a saved monthly budget", async () => {
    expect((await del(4)).status).toBe(409);
    expect(await count("rep_budgets WHERE rep_id=4")).toBe(1);
  });
  it("still deletes a rep with no history, and answers the same for one that is already gone", async () => {
    expect((await del(3)).status).toBe(200);
    expect(await count("reps WHERE id=3")).toBe(0);
    expect((await del(3)).status).toBe(200);
  });
  it("rejects an id that is not a number", async () => {
    expect((await del("abc")).status).toBe(400);
  });
});
